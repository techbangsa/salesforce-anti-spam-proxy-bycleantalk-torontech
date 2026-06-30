const express = require('express');
const axios = require('axios');
const router = express.Router();

const { resolveTenant } = require('../config/tenants');
const { logHit } = require('../utils/logger');

const CLEANTALK_API_URL = 'https://moderate.cleantalk.org/api2.0';

function getClientIp(req) {
  return req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.socket.remoteAddress || '';
}

router.get('/', (req, res) => {
  logHit({ event: 'webhook.ping', ip: getClientIp(req) });
  res.status(200).json({
    status: 'success',
    message: 'Webhook API is ready',
    timestamp: new Date().toISOString(),
  });
});

/**
 * POST /api/webhook/lead
 *
 * Receives form data from a Shopify storefront, checks it with CleanTalk,
 * then forwards clean submissions to Salesforce Web-to-Lead.
 *
 * Multi-tenant: the tenant (qualitest / torontech / ...) is resolved from an
 * optional `tenant` field in the body, otherwise from the request Origin.
 * Each tenant uses its own CleanTalk API key and Salesforce URL.
 *
 * Expected JSON body:
 * {
 *   formData: { ...all Salesforce hidden + visible fields... },
 *   senderEmail: "user@example.com",
 *   senderName: "First Last",
 *   message: "The message/description field",
 *   submitTime: 25,        // seconds from page load to submit
 *   tenant: "torontech"    // optional; defaults to origin/Referer match
 * }
 */
router.post('/lead', async (req, res) => {
  const ip = getClientIp(req);

  // Resolve the tenant for this request.
  const { key: tenantKey, config: tenant } = resolveTenant(req, req.body.tenant);

  try {
    const { formData, senderEmail, senderName, message, submitTime } = req.body;

    logHit({
      event: 'lead.received',
      tenant: tenantKey,
      ip,
      details: { senderEmail: senderEmail || null, origin: req.headers['origin'] || null },
    });

    if (!formData || !senderEmail) {
      logHit({ event: 'lead.invalid', tenant: tenantKey, ip, details: { reason: 'missing formData or senderEmail' } });
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: formData, senderEmail',
      });
    }

    if (!tenant.cleanTalkApiKey || !tenant.salesforceUrl) {
      console.error(`[Config] Tenant "${tenantKey}" is missing CleanTalk key or Salesforce URL`);
      logHit({ event: 'lead.misconfigured', tenant: tenantKey, ip });
      return res.status(500).json({
        success: false,
        error: 'Tenant is not configured',
      });
    }

    // --- Step 1: Check with CleanTalk ---
    const cleanTalkPayload = {
      method_name: 'check_message',
      auth_key: tenant.cleanTalkApiKey,
      sender_email: senderEmail,
      sender_nickname: senderName || '',
      sender_ip: ip,
      submit_time: submitTime || 0,
      message: message || '',
      sender_info: JSON.stringify({
        REFERRER: req.headers['referer'] || req.headers['referrer'] || '',
        USER_AGENT: req.headers['user-agent'] || '',
      }),
    };

    console.log(`[CleanTalk][${tenantKey}] Checking submission from:`, senderEmail);

    let isSpam = false;
    let cleanTalkResponse = null;

    try {
      const ctResponse = await axios.post(CLEANTALK_API_URL, cleanTalkPayload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 10000, // 10s timeout
      });

      cleanTalkResponse = ctResponse.data;
      console.log(`[CleanTalk][${tenantKey}] Response:`, JSON.stringify(cleanTalkResponse));

      // allow === 0 means spam
      if (cleanTalkResponse && cleanTalkResponse.allow === 0) {
        isSpam = true;
      }
    } catch (ctError) {
      // If CleanTalk API fails, log but still forward to Salesforce (don't lose real leads)
      console.error(`[CleanTalk][${tenantKey}] API error (will forward anyway):`, ctError.message);
      logHit({ event: 'cleantalk.error', tenant: tenantKey, ip, details: { senderEmail, error: ctError.message } });
    }

    // --- Step 2: If spam, reject ---
    if (isSpam) {
      console.log(`[CleanTalk][${tenantKey}] SPAM DETECTED - Blocked:`, senderEmail, '| Reason:', cleanTalkResponse?.comment);
      logHit({
        event: 'lead.spam',
        tenant: tenantKey,
        ip,
        details: { senderEmail, reason: cleanTalkResponse?.comment || null },
      });
      return res.status(200).json({
        success: false,
        spam: true,
        reason: cleanTalkResponse?.comment || 'Submission blocked by anti-spam',
      });
    }

    // --- Step 3: Forward clean submission to Salesforce ---
    const salesforceUrl = tenant.salesforceUrl;

    // Convert formData object to URL-encoded string
    const urlEncodedData = new URLSearchParams(formData).toString();

    console.log(`[Salesforce][${tenantKey}] Forwarding lead from:`, senderEmail);

    const sfResponse = await axios.post(salesforceUrl, urlEncodedData, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      maxRedirects: 0, // Salesforce redirects after success, we don't need to follow
      validateStatus: (status) => status < 500, // Accept 2xx and 3xx as success
    });

    console.log(`[Salesforce][${tenantKey}] Response status:`, sfResponse.status);

    logHit({
      event: 'lead.forwarded',
      tenant: tenantKey,
      ip,
      details: { senderEmail, salesforceStatus: sfResponse.status },
    });

    return res.status(200).json({
      success: true,
      message: 'Lead submitted successfully',
    });
  } catch (error) {
    console.error(`[Proxy][${tenantKey}] Unexpected error:`, error.message);
    logHit({ event: 'lead.error', tenant: tenantKey, ip, details: { error: error.message } });
    return res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  }
});

module.exports = router;
