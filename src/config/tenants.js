/**
 * Multi-tenant configuration.
 *
 * Each tenant has its own CleanTalk API key and Salesforce Web-to-Lead URL,
 * all sourced from environment variables. New tenants can be added here by
 * defining a new entry plus the matching env vars.
 *
 * A tenant is resolved per request in this order:
 *   1. The `IS_TORONTECH` flag in the request body (sent by the torontech storefront).
 *   2. Explicit `tenant` field in the request body (e.g. "torontech").
 *   3. The request Origin / Referer matched against each tenant's `origins`.
 *   4. The DEFAULT_TENANT fallback.
 */

/**
 * Interpret a flag that may arrive as a boolean, number or string
 * (e.g. true, 1, "true", "1", "yes" from a urlencoded/JSON form).
 */
function isTruthyFlag(value) {
  if (value === true) return true;
  return ['true', '1', 'yes'].includes(String(value).trim().toLowerCase());
}

const DEFAULT_TENANT = 'qualitest';

const tenants = {
  qualitest: {
    name: 'qualitest',
    cleanTalkApiKey: process.env.CLEANTALK_API_KEY,
    salesforceUrl: process.env.SALESFORCE_URL,
    origins: ['https://qualitest.us', 'https://www.qualitest.us'],
  },
  torontech: {
    name: 'torontech',
    cleanTalkApiKey: process.env.CLEANTALK_API_KEY_TORONTECH,
    salesforceUrl: process.env.SALESFORCE_URL_TORONTECH,
    origins: ['http://shop.torontech.com', 'https://shop.torontech.com'],
  },
};

/**
 * Resolve which tenant a request belongs to.
 *
 * @param {object} req - Express request.
 * @param {string} [explicitTenant] - Optional tenant key from the request body.
 * @returns {{key: string, config: object}} Resolved tenant key and its config.
 */
function resolveTenant(req, explicitTenant) {
  const body = req.body || {};

  // 1. torontech storefront sends an explicit IS_TORONTECH flag.
  if (isTruthyFlag(body.IS_TORONTECH)) {
    return { key: 'torontech', config: tenants.torontech };
  }

  // 2. Explicit tenant from the request body.
  if (explicitTenant && tenants[explicitTenant]) {
    return { key: explicitTenant, config: tenants[explicitTenant] };
  }

  // 3. Match against the request Origin / Referer.
  const source = req.headers['origin'] || req.headers['referer'] || req.headers['referrer'] || '';
  if (source) {
    for (const [key, config] of Object.entries(tenants)) {
      if (config.origins.some((o) => source.startsWith(o))) {
        return { key, config };
      }
    }
  }

  // 4. Fallback to the default tenant.
  return { key: DEFAULT_TENANT, config: tenants[DEFAULT_TENANT] };
}

module.exports = { tenants, resolveTenant, DEFAULT_TENANT };
