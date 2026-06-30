const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const webhookRoutes = require('./routes/webhook');
const { tenants } = require('./config/tenants');

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;

// CORS configuration - allow Shopify storefront origins.
// Sources, deduplicated:
//   1. ALLOWED_ORIGINS env var (comma-separated)
//   2. Every tenant's configured `origins` (keeps CORS in sync with tenant resolution)
const envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
const tenantOrigins = Object.values(tenants).flatMap(t => t.origins || []);
const allowedOrigins = [...new Set([...envOrigins, ...tenantOrigins])];

app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (curl, server-to-server, etc.)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Routes
app.get("/", (req, res) => {
  res.send("Salesforce Proxy API running 🚀");
});

// Use the webhook routes
app.use('/api/webhook', webhookRoutes);

app.listen(port, () => {
  console.log(`EXPRESS API IS RUNNING ON PORT ${port}`);
});

module.exports = app;