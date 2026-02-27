const express = require('express');
const axios = require('axios');
const router = express.Router();

const CLEANTALK_API_URL = 'https://moderate.cleantalk.org/api2.0';

router.get('/', (req, res) => {
  res.status(200).json({
    status: 'success',
    message: 'Webhook API is ready',
    timestamp: new Date().toISOString(),
  });
});

/**
 * POST /api/webhook/lead
 *
 * Receives form data from Shopify storefront, checks with CleanTalk,
 * then forwards clean submissions to Salesforce Web-to-Lead.
 *
 * Expected JSON body:
 * {
 *   formData: { ...all Salesforce hidden + visible fields... },
 *   senderEmail: "user@example.com",
 *   senderName: "First Last",
 *   message: "The message/description field",
 *   submitTime: 25  // seconds from page load to submit
 * }
 */
router.post('/lead', async (req, res) => {
  try {
    const { formData, senderEmail, senderName, message, submitTime } = req.body;

    if (!formData || !senderEmail) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: formData, senderEmail',
      });
    }

    // --- Step 1: Check with CleanTalk ---
    const cleanTalkPayload = {
      method_name: 'check_message',
      auth_key: process.env.CLEANTALK_API_KEY,
      sender_email: senderEmail,
      sender_nickname: senderName || '',
      sender_ip: req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.socket.remoteAddress || '',
      submit_time: submitTime || 0,
      message: message || '',
      sender_info: JSON.stringify({
        REFERRER: req.headers['referer'] || req.headers['referrer'] || '',
        USER_AGENT: req.headers['user-agent'] || '',
      }),
    };

    console.log('[CleanTalk] Checking submission from:', senderEmail);

    let isSpam = false;
    let cleanTalkResponse = null;

    try {
      const ctResponse = await axios.post(CLEANTALK_API_URL, cleanTalkPayload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 10000, // 10s timeout
      });

      cleanTalkResponse = ctResponse.data;
      console.log('[CleanTalk] Response:', JSON.stringify(cleanTalkResponse));

      // allow === 0 means spam
      if (cleanTalkResponse && cleanTalkResponse.allow === 0) {
        isSpam = true;
      }
    } catch (ctError) {
      // If CleanTalk API fails, log but still forward to Salesforce (don't lose real leads)
      console.error('[CleanTalk] API error (will forward anyway):', ctError.message);
    }

    // --- Step 2: If spam, reject ---
    if (isSpam) {
      console.log('[CleanTalk] SPAM DETECTED - Blocked:', senderEmail, '| Reason:', cleanTalkResponse?.comment);
      return res.status(200).json({
        success: false,
        spam: true,
        reason: cleanTalkResponse?.comment || 'Submission blocked by anti-spam',
      });
    }

    // --- Step 3: Forward clean submission to Salesforce ---
    const salesforceUrl = process.env.SALESFORCE_URL;

    // Convert formData object to URL-encoded string
    const urlEncodedData = new URLSearchParams(formData).toString();

    console.log('[Salesforce] Forwarding lead from:', senderEmail);

    const sfResponse = await axios.post(salesforceUrl, urlEncodedData, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      maxRedirects: 0, // Salesforce redirects after success, we don't need to follow
      validateStatus: (status) => status < 500, // Accept 2xx and 3xx as success
    });

    console.log('[Salesforce] Response status:', sfResponse.status);

    return res.status(200).json({
      success: true,
      message: 'Lead submitted successfully',
    });
  } catch (error) {
    console.error('[Proxy] Unexpected error:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
});

module.exports = router;