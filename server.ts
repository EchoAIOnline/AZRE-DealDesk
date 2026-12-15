// AZRE DealDesk Server Entry
import { timingSafeEqual } from "node:crypto";
import express from "express";
import path from "path";

// Initialize SES client lazily
let sesClient: any = null;

function sanitizeRegion(region: string): string {
  if (!region) return "us-east-2";
  const r = region.toLowerCase();
  if (r.includes('ohio')) return 'us-east-2';
  if (r.includes('virginia')) return 'us-east-1';
  if (r.includes('california')) return 'us-west-1';
  if (r.includes('oregon')) return 'us-west-2';
  const match = r.match(/([a-z]{2}-[a-z]+-\d+)/);
  if (match) return match[1];
  return region.trim();
}

async function getSESClient() {
  if (!sesClient) {
    const { SESClient } = await import("@aws-sdk/client-ses");
    const region = process.env.APP_AWS_REGION || process.env.AWS_REGION || "us-east-2";
    const config: any = {
      region: sanitizeRegion(region),
    };

    const accessKeyId = process.env.APP_AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.APP_AWS_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;

    if (accessKeyId && secretAccessKey) {
      config.credentials = {
        accessKeyId: accessKeyId,
        secretAccessKey: secretAccessKey,
      };
      // Only use session token if it's explicitly provided via APP_ env var to avoid picking up Vercel's token
      if (process.env.APP_AWS_SESSION_TOKEN) {
        config.credentials.sessionToken = process.env.APP_AWS_SESSION_TOKEN;
      } else if (process.env.AWS_SESSION_TOKEN && !process.env.APP_AWS_ACCESS_KEY_ID) {
        // If falling back to AWS_ACCESS_KEY_ID, also fallback to AWS_SESSION_TOKEN
        config.credentials.sessionToken = process.env.AWS_SESSION_TOKEN;
      }
    } else {
      console.warn("AWS credentials missing from environment variables. Relying on default AWS provider chain.");
    }

    sesClient = new SESClient(config);
  }
  return sesClient;
}

async function mountApiRoutes(app: express.Router) {
  const [
    { zillow, sendEmail, geminiComps, geminiChat },
    { default: operateHandler },
    { default: dashboardWidgetsHandler },
    { default: tasksHandler },
    { GoogleGenAI, Type },
    { createClient },
    { makeHandler: makeDealDeskPluginHandler },
    { makeHostedHandler, resourceMetadata },
    { executeGetDashboardWidgets, hydrateCustomDashboardWidgets },
    { dedupeCustomDashboards },
    { SendEmailCommand },
  ] = await Promise.all([
    import('./api/mcp'),
    import('./api/ai/operate'),
    import('./api/dashboard-widgets'),
    import('./api/tasks'),
    import('@google/genai'),
    import('@supabase/supabase-js'),
    import('./integrations/dealdesk/backend/handler.mjs'),
    import('./integrations/dealdesk/backend/hosted.mjs'),
    import('./integrations/dealdesk/src/dashboard.mjs'),
    import('./shared/dashboardWidgetCatalog.mjs'),
    import('@aws-sdk/client-ses'),
  ]);

  // API route for Zillow Scraper (BrightData)
  app.post("/api/test-timeout", async (req, res) => {
    await new Promise(resolve => setTimeout(resolve, 65000));
    res.json({ status: 'success' });
  });

  app.post("/api/zillow-data", async (req, res) => {
    try {
      const { url } = req.body;
      if (!url) {
        return res.status(400).json({ status: 'error', message: 'URL is required' });
      }

      const apiKey = process.env.BRIGHTDATA_API_KEY || "008b1060-0915-4386-b2d1-b84270cbd5b9";
      const collectorId = process.env.BRIGHTDATA_COLLECTOR_ID || "gd_lfqkr8wm13ixtbd8f5";

      if (!collectorId) {
        return res.status(400).json({ 
            status: 'error', 
            message: 'To use this feature, please create a Zillow Web Scraper in BrightData, and add your Collector ID to the BRIGHTDATA_COLLECTOR_ID environment variable in .env' 
        });
      }

      const isDataset = collectorId.startsWith('gd_');
      let endpoint = `https://api.brightdata.com/dca/trigger?collector=${collectorId}&sync=true`;
      let payload: any = [{ url }];
      
      if (isDataset) {
          endpoint = `https://api.brightdata.com/datasets/v3/scrape?dataset_id=${collectorId}&include_errors=true&discover_new=true`;
          payload = { input: [{ url }], limit_per_input: null };
      }

      // Trigger BrightData scraper synchronously
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      let result;
      const textResponse = await response.text();
      try {
          result = JSON.parse(textResponse);
      } catch (err) {
          return res.status(response.status).json({ 
              status: 'error', 
              message: `BrightData API Error: ${textResponse}` 
          });
      }
      
      if (!response.ok) {
         return res.status(response.status).json({ status: 'error', message: result.error || result.message || 'Failed to scrape Zillow via BrightData' });
      }

      let parsedData = Array.isArray(result) ? result : (result.data || [result]);
      
      parsedData = parsedData.map((item: any) => {
          if (item.address && typeof item.address === 'object') {
              const a = item.address;
              item.address = `${a.streetAddress || ''}, ${a.city || ''}, ${a.state || ''} ${a.zipcode || ''}`.replace(/^, /, '').trim();
          }

          // Extract photos
          const rawPhotos = item.photos || item.responsivePhotos || item.desktopWebHdpImageCarousel || [];
          if (Array.isArray(rawPhotos)) {
              item.mappedPhotos = rawPhotos.map((p: any) => {
                  if (typeof p === 'string' && p.startsWith('http')) return p;
                  if (p?.url && typeof p.url === 'string' && p.url.startsWith('http')) return p.url;
                  if (p?.mixedSources && p.mixedSources.jpeg && p.mixedSources.jpeg.length > 0) {
                      return p.mixedSources.jpeg[p.mixedSources.jpeg.length - 1].url;
                  }
                  return null;
              }).filter((url: any) => url);
          }

          // Extract Agent info
          const attr = item.attributionInfo || {};
          const provided = item.listing_provided_by || {};
          item.mappedAgentName = attr.agentName || provided.name || null;
          item.mappedAgentPhone = attr.agentPhoneNumber || provided.phone || null;
          item.mappedAgentBrokerage = attr.brokerName || provided.brokerage || null;
          item.mappedAgentBrokerPhone = attr.brokerPhoneNumber || provided.brokerPhoneNumber || null;

          // MLS & Listing Type
          item.mappedMlsNumber = attr.mlsId || item.mls_id || null;
          if (item.mappedMlsNumber) {
              item.mappedListingType = 'Listed On MLS';
          } else {
              item.mappedListingType = 'Off-Market';
          }

          // Days on Zillow -> Date Listed
          if (typeof item.daysOnZillow === 'number') {
              const dateListed = new Date();
              dateListed.setDate(dateListed.getDate() - item.daysOnZillow);
              item.mappedDateListed = dateListed.toISOString().split('T')[0];
          }

          // Extract Comps
          if (Array.isArray(item.homeValuation) && item.homeValuation.length > 0) {
              try {
                  const hv = typeof item.homeValuation[0] === 'string' ? JSON.parse(item.homeValuation[0]) : item.homeValuation[0];
                  if (hv && hv.comparables && Array.isArray(hv.comparables.comps)) {
                      const comps = hv.comparables.comps;
                      const soldComps = comps.filter((c: any) => c.property && c.property.homeStatus === 'RECENTLY_SOLD');
                      soldComps.sort((a: any, b: any) => (b.property.dateSold || 0) - (a.property.dateSold || 0));
                      
                                            item.mappedComps = soldComps.map((c: any) => {
                          const p = c.property;
                          let dateStr = '';
                          if (p.dateSold) {
                              const d = new Date(p.dateSold);
                              // Format as MM/DD/YYYY
                              const month = String(d.getUTCMonth() + 1).padStart(2, '0');
                              const day = String(d.getUTCDate()).padStart(2, '0');
                              const year = d.getUTCFullYear();
                              dateStr = `${month}/${day}/${year}`;
                          }
                          return {
                              address: p.address ? `${p.address.streetAddress || ''}, ${p.address.city || ''}, ${p.address.state || ''} ${p.address.zipcode || ''}`.replace(/^, /, '').trim() : '',
                              salePrice: p.lastSoldPrice || p.price || 0,
                              saleDate: dateStr,
                              sqft: p.livingAreaValue || p.livingArea || 0
                          };
                      });
                  }
              } catch (err) {
                  console.error('Error parsing homeValuation:', err);
              }
          }

          return item;
      });

      res.json({ status: 'success', data: parsedData });
    } catch (e: any) {
      console.error("Error scraping Zillow:", e);
      res.status(500).json({ status: 'error', message: e.message || 'Unknown server error' });
    }
  });

  // API route for email
  app.post("/api/send-email", async (req, res) => {
    try {
      const { action, data } = req.body;
      
      if (action !== 'send_bulk_email' || !data) {
        return res.status(400).json({ status: 'error', message: 'Invalid payload' });
      }

      const { recipients, subject, body, fromAddress } = data;

      if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return res.status(400).json({ status: 'error', message: 'Missing recipients' });
      }

      const client = await getSESClient();
      
      // Determine sender. Fallback to env var or a hardcoded string if neither is provided.
      const sender = fromAddress || process.env.AWS_SES_FROM_ADDRESS;
      if (!sender) {
         return res.status(400).json({ status: 'error', message: 'Sender (fromAddress) is required' });
      }

      // Send to each recipient. In a real bulk scenario, you might use SendBulkTemplatedEmail
      // but to keep it simple and compatible, we'll loop through recipients.
      const results = [];
      for (const recipient of recipients) {
        const toAddress = recipient.email;
        if (!toAddress) continue;
        
        try {
          const command = new SendEmailCommand({
            Source: sender,
            Destination: {
              ToAddresses: [toAddress],
            },
            Message: {
              Subject: { Data: subject },
              Body: {
                Html: { Data: body }, // Assume body is HTML
              },
            },
          });
          const response = await client.send(command);
          results.push({ email: toAddress, status: 'success', messageId: response.MessageId });
        } catch (err: any) {
          console.error(`Failed to send email to ${toAddress}:`, err);
          results.push({ email: toAddress, status: 'error', error: err.message });
        }
      }

      // If all failed, throw an error
      const allFailed = results.length > 0 && results.every(r => r.status === 'error');
      if (allFailed) {
         return res.status(500).json({ status: 'error', message: `Failed to send emails: ${results[0]?.error}` });
      }

      res.json({ status: 'success', results });
    } catch (e: any) {
      console.error("Error sending email via SES:", e);
      res.status(500).json({ status: 'error', message: e.message || 'Unknown server error' });
    }
  });

  
// --- Microsoft OAuth Setup ---
const MS_TENANT = 'common';
const MS_CLIENT_ID = process.env.MS_CLIENT_ID || '';
const MS_CLIENT_SECRET = process.env.MS_CLIENT_SECRET || '';

// In-memory store for tokens (for single-user demo purposes)
let msAccessToken: string | null = null;
let msRefreshToken: string | null = null;

app.get('/api/auth/microsoft/url', (req, res) => {
  const redirectUri = `${process.env.APP_URL || 'http://localhost:3000'}/auth/callback`;
  const params = new URLSearchParams({
    client_id: MS_CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: 'offline_access Mail.Read',
  });
  const authUrl = `https://login.microsoftonline.com/${MS_TENANT}/oauth2/v2.0/authorize?${params.toString()}`;
  res.json({ url: authUrl });
});

app.get('/api/auth/microsoft/status', (req, res) => {
  res.json({ connected: !!msAccessToken });
});

app.get('/auth/callback', async (req, res) => {
  const { code } = req.query;
  const redirectUri = `${process.env.APP_URL || 'http://localhost:3000'}/auth/callback`;

  try {
    if (code) {
      const tokenResponse = await fetch(`https://login.microsoftonline.com/${MS_TENANT}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: MS_CLIENT_ID,
          client_secret: MS_CLIENT_SECRET,
          code: code as string,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
      });
      const tokenData = await tokenResponse.json();
      if (tokenData.access_token) {
        msAccessToken = tokenData.access_token;
        msRefreshToken = tokenData.refresh_token || null;
      }
    }
  } catch (err) {
    console.error('Error exchanging code:', err);
  }

  res.send(`
    <html>
      <body>
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, '*');
            window.close();
          } else {
            window.location.href = '/';
          }
        </script>
        <p>Authentication complete. This window should close automatically.</p>
      </body>
    </html>
  `);
});

// Fetch emails from Graph API
app.get('/api/emails/acquisitions', async (req, res) => {
  if (!msAccessToken) {
    return res.status(401).json({ error: 'Not connected to Microsoft' });
  }
  try {
    // Fetch top 50 emails including full body, recipients, and read status
    const response = await fetch('https://graph.microsoft.com/v1.0/me/messages?$top=50&$select=id,subject,bodyPreview,body,receivedDateTime,from,toRecipients,hasAttachments,isRead', {
      headers: {
        'Authorization': `Bearer ${msAccessToken}`
      }
    });
    
    if (response.status === 401) {
      msAccessToken = null; // Token expired
      return res.status(401).json({ error: 'Token expired' });
    }

    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error('Error fetching emails:', err);
    res.status(500).json({ error: 'Failed to fetch emails' });
  }
});

// Single email details endpoint
app.get('/api/emails/:id', async (req, res) => {
  if (!msAccessToken) {
    return res.status(401).json({ error: 'Not connected to Microsoft' });
  }
  try {
    const response = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(req.params.id)}?$select=id,subject,bodyPreview,body,receivedDateTime,from,toRecipients,hasAttachments,isRead`, {
      headers: {
        'Authorization': `Bearer ${msAccessToken}`
      }
    });
    if (response.status === 401) {
      msAccessToken = null;
      return res.status(401).json({ error: 'Token expired' });
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error('Error fetching single email:', err);
    res.status(500).json({ error: 'Failed to fetch email details' });
  }
});

    // Gemini Comps endpoint
  app.post("/api/gemini/comps", async (req, res) => {
    try {
      const { address, sqft, beds, baths } = req.body;
      if (!address) {
        return res.status(400).json({ status: 'error', message: 'Address is required' });
      }

      const apiKey = process.env.GEMINI_API_KEY_2;
      if (!apiKey) {
        return res.status(500).json({ status: 'error', message: 'GEMINI_API_KEY is not configured on the server.' });
      }

      const ai = new GoogleGenAI({ 
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const prompt = `Address: ${address}
Square Footage: ${sqft || 'Unknown'}
Bedrooms: ${beds || 'Unknown'}
Bathrooms: ${baths || 'Unknown'}

Find 3 closed, on-market retail MLS sales, After Repaired Comparable sales within 2026 that match this property’s Square footage within 300 sqft larger or smaller, bedrooms and bathroom that is no more then 1 mile away from the subject property. Give me the comps that are in the highest price ranges. Can this be acheaved?`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                address: { type: Type.STRING },
                sqft: { type: Type.INTEGER },
                saleDate: { type: Type.STRING, description: "Format as MM/DD/YYYY" },
                salePrice: { type: Type.NUMBER }
              },
              required: ["address", "sqft", "saleDate", "salePrice"]
            }
          }
        }
      });

      const text = response.text;
      if (!text) throw new Error("No text generated");
      const comps = JSON.parse(text);

      res.json({ status: 'success', data: comps });
    } catch (err: any) {
      console.error("Error from Gemini API:", err);
      let errorMessage = err.message; try { const parsed = JSON.parse(err.message); if (parsed.error && parsed.error.message) { errorMessage = parsed.error.message; } } catch (e) {} res.status(500).json({ status: "error", message: errorMessage });
    }
  });

  // Gemini Chat endpoint
  app.post("/api/gemini/chat", async (req, res) => {
    try {
      const { message } = req.body;
      if (!message) {
        return res.status(400).json({ status: 'error', message: 'Message is required' });
      }

      const apiKey = process.env.GEMINI_API_KEY_2;
      if (!apiKey) {
        return res.status(500).json({ status: 'error', message: 'GEMINI_API_KEY is not configured on the server.' });
      }

      const ai = new GoogleGenAI({ 
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: message,
        config: {
          tools: [{ googleSearch: {} }],
        }
      });

      const text = response.text;
      if (!text) throw new Error("No text generated");

      res.json({ status: 'success', reply: text });
    } catch (err: any) {
      console.error("Error from Gemini API:", err);
      let errorMessage = err.message; try { const parsed = JSON.parse(err.message); if (parsed.error && parsed.error.message) { errorMessage = parsed.error.message; } } catch (e) {} res.status(500).json({ status: "error", message: errorMessage });
    }
  });

  // Dedicated, organization-scoped MCP plugin endpoint.
  if (!process.env.DEALDESK_PLUGIN_ORGANIZATION_ID) {
    process.env.DEALDESK_PLUGIN_ORGANIZATION_ID = 'org_azre_00001';
  }
  if (!process.env.DEALDESK_PLUGIN_WRITES) {
    process.env.DEALDESK_PLUGIN_WRITES = 'true';
  }
  if (!process.env.DEALDESK_PLUGIN_ARCHIVE) {
    process.env.DEALDESK_PLUGIN_ARCHIVE = 'true';
  }
  app.post("/api/ai/plugin", makeDealDeskPluginHandler({ createClient, services: { zillow, sendEmail, geminiComps, geminiChat } }));
  app.all('/api/mcp', makeHostedHandler({ createClient, zillow, sendEmail, geminiComps, geminiChat }));
  app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp'], (_req, res) => res.json(resourceMetadata));

  // --- AI Employee Operating Endpoint ---
  app.post("/api/ai/operate", (req, res) => operateHandler(req, res));

  // --- Shared CustomDashboards API & RLS-safe fallback endpoints ---
  const verifyCustomDashboardCaller = async (req: express.Request) => {
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
    if (!supabaseUrl || (!serviceRoleKey && !anonKey)) {
      return { status: 501, error: 'Database configuration missing on server' } as const;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return { status: 401, error: 'Missing Authorization header' } as const;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      return { status: 401, error: 'Empty Bearer token' } as const;
    }

    const apiKeys = [
      process.env.DEALDESK_API_KEY,
      process.env.DEALDESK_PLUGIN_API_KEY,
      process.env.DEALDESK_PLUGIN_API_KEY2,
    ].filter((k): k is string => typeof k === 'string' && k.length > 0);

    if (apiKeys.some(k => {
      const ba = Buffer.from(token);
      const bb = Buffer.from(k);
      return ba.length === bb.length && timingSafeEqual(ba, bb);
    })) {
      const admin = createClient(supabaseUrl, serviceRoleKey || anonKey, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      return { status: 200, admin, user: null, orgId: process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || 'org_azre_00001' } as const;
    }

    const authClient = createClient(supabaseUrl, serviceRoleKey || anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: authData, error: authErr } = await authClient.auth.getUser(token);
    if (authErr || !authData?.user) {
      return { status: 401, error: 'Invalid or expired session' } as const;
    }

    const admin = serviceRoleKey
      ? authClient
      : createClient(supabaseUrl, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${token}` } },
        });

    let orgId: string | null = null;
    const byId = await admin.from('Users').select('organization_id').eq('id', authData.user.id).maybeSingle();
    if (byId.data?.organization_id) {
      orgId = byId.data.organization_id;
    } else if (authData.user.email) {
      const byEmail = await admin.from('Users').select('organization_id').eq('email', authData.user.email).maybeSingle();
      if (byEmail.data?.organization_id) {
        orgId = byEmail.data.organization_id;
      }
    }

    return { status: 200, admin, user: authData.user, orgId: orgId || 'org_azre_00001' } as const;
  };

  const handleLoadCustomDashboards = async (req: express.Request, res: express.Response) => {
    try {
      const ctx = await verifyCustomDashboardCaller(req);
      if (ctx.status !== 200) {
        return res.status(ctx.status).json({ status: 'error', message: ctx.error });
      }
      const op = String(req.query?.op || '').toLowerCase();
      if (op === 'widgets') {
        const rawInput: Record<string, any> = req.method === 'POST' && req.body && typeof req.body === 'object' ? req.body : (req.query || {});
        const widgetInput: Record<string, any> = {
          ...(rawInput.group ? { group: rawInput.group } : {}),
          ...(rawInput.widget_type ? { widget_type: rawInput.widget_type } : {}),
          ...(Array.isArray(rawInput.widget_types) ? { widget_types: rawInput.widget_types } : typeof rawInput.widget_types === 'string' && rawInput.widget_types ? { widget_types: rawInput.widget_types.split(',').map((s: string) => s.trim()).filter(Boolean) } : {}),
          ...(rawInput.dashboard_id !== undefined && rawInput.dashboard_id !== '' ? { dashboard_id: /^\d+$/.test(String(rawInput.dashboard_id)) ? Number(rawInput.dashboard_id) : String(rawInput.dashboard_id) } : {}),
          ...(rawInput.timeframe ? { timeframe: rawInput.timeframe } : {}),
          ...(rawInput.include_chart !== undefined ? { include_chart: rawInput.include_chart === true || rawInput.include_chart === 'true' } : {}),
          ...(rawInput.include_custom_dashboards !== undefined ? { include_custom_dashboards: rawInput.include_custom_dashboards === true || rawInput.include_custom_dashboards === 'true' } : {}),
        };
        const widgetData = await executeGetDashboardWidgets(ctx.admin, widgetInput, ctx.orgId);
        return res.json({ status: 'success', data: widgetData });
      }
      const idParam = req.query?.id ?? req.body?.id;
      const includeData =
        req.query?.include_data === 'true' ||
        req.query?.include_widgets === 'true' ||
        req.body?.include_data === true ||
        req.body?.include_widgets === true;
      let query = ctx.admin.from('CustomDashboards').select('*').order('id', { ascending: true });
      if (idParam !== undefined && idParam !== '') {
        const matchId: string | number = /^\d+$/.test(String(idParam)) ? Number(idParam) : String(idParam);
        query = query.eq('id', matchId);
      }
      const { data, error } = await query;
      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      const rawRows = data || [];
      const rows = (idParam !== undefined && idParam !== '') ? rawRows : dedupeCustomDashboards(rawRows);
      if (!includeData) {
        return res.json({ status: 'success', data: rows });
      }
      const snapshot = await executeGetDashboardWidgets(ctx.admin, {
        ...(idParam !== undefined && idParam !== '' ? { dashboard_id: /^\d+$/.test(String(idParam)) ? Number(idParam) : String(idParam) } : {}),
        include_custom_dashboards: false,
      }, ctx.orgId);
      const hydrated = rows.map(r => ({
        ...r,
        resolvedWidgets: hydrateCustomDashboardWidgets(r.widgets, snapshot.widgets),
      }));
      return res.json({
        status: 'success',
        data: hydrated,
        widgetCatalog: snapshot.widgetCatalog,
        widgets: snapshot.widgets,
        dispositionMetrics: snapshot.dispositionMetrics,
        offMarketTrackingSummary: snapshot.offMarketTrackingSummary,
        reportingMetadata: snapshot.reportingMetadata,
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'error', message: err?.message || 'Failed to load custom dashboards' });
    }
  };

  const handleSaveCustomDashboard = async (req: express.Request, res: express.Response) => {
    try {
      const ctx = await verifyCustomDashboardCaller(req);
      if (ctx.status !== 200) {
        return res.status(ctx.status).json({ status: 'error', message: ctx.error });
      }
      const raw = req.body?.record || req.body;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return res.status(400).json({ status: 'error', message: 'Missing dashboard record' });
      }

      const now = new Date().toISOString();
      let activePayload: Record<string, any> = {
        ...raw,
        user_id: raw.user_id || ctx.user?.id || null,
        organization_id: raw.organization_id || ctx.orgId || 'org_azre_00001',
        widgets: Array.isArray(raw.widgets) ? raw.widgets : [],
        updatedAt: raw.updatedAt || now,
        ...(raw.createdAt ? {} : { createdAt: now }),
      };
      if (activePayload.id !== undefined && activePayload.id !== null && /^\d+$/.test(String(activePayload.id))) {
        activePayload.id = Number(activePayload.id);
      }

      let { data, error } = await ctx.admin.from('CustomDashboards').upsert(activePayload).select().single();
      if (error && `${error.message || ''} ${error.details || ''}`.toLowerCase().match(/bigint|integer/)) {
        if (typeof activePayload.id === 'string' && !/^\d+$/.test(activePayload.id)) {
          delete activePayload.id;
        }
        const retryInt = await ctx.admin.from('CustomDashboards').insert(activePayload).select().single();
        data = retryInt.data;
        error = retryInt.error;
      }

      let retryCount = 0;
      while (error && error.message && error.message.includes('Could not find the') && error.message.includes('column') && retryCount < 10) {
        const match = error.message.match(/Could not find the '([^']+)' column/);
        if (!match?.[1]) break;
        delete activePayload[match[1]];
        const retry = activePayload.id === undefined
          ? await ctx.admin.from('CustomDashboards').insert(activePayload).select().single()
          : await ctx.admin.from('CustomDashboards').upsert(activePayload).select().single();
        data = retry.data;
        error = retry.error;
        retryCount++;
      }

      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      return res.json({ status: 'success', data });
    } catch (err: any) {
      return res.status(500).json({ status: 'error', message: err?.message || 'Failed to save custom dashboard' });
    }
  };

  const handleDeleteCustomDashboard = async (req: express.Request, res: express.Response) => {
    try {
      const ctx = await verifyCustomDashboardCaller(req);
      if (ctx.status !== 200) {
        return res.status(ctx.status).json({ status: 'error', message: ctx.error });
      }
      const rawId = req.query?.id ?? req.body?.id;
      if (rawId === undefined || rawId === null || rawId === '') {
        return res.status(400).json({ status: 'error', message: 'Missing dashboard id' });
      }
      const matchId: string | number = /^\d+$/.test(String(rawId)) ? Number(rawId) : String(rawId);
      const { error } = await ctx.admin.from('CustomDashboards').delete().eq('id', matchId);
      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      return res.json({ status: 'success', deleted: true, id: matchId });
    } catch (err: any) {
      return res.status(500).json({ status: 'error', message: err?.message || 'Failed to delete custom dashboard' });
    }
  };

  app.get('/api/custom-dashboards', handleLoadCustomDashboards);
  app.post('/api/custom-dashboards', handleSaveCustomDashboard);
  app.put('/api/custom-dashboards', handleSaveCustomDashboard);
  app.patch('/api/custom-dashboards', handleSaveCustomDashboard);
  app.delete('/api/custom-dashboards', handleDeleteCustomDashboard);
  app.post('/api/custom-dashboards/load', handleLoadCustomDashboards);
  app.post('/api/custom-dashboards/save', handleSaveCustomDashboard);
  app.post('/api/custom-dashboards/delete', handleDeleteCustomDashboard);
  app.all('/api/custom-dashboards/widgets', (req, res) => {
    req.query.op = 'widgets';
    return handleLoadCustomDashboards(req, res);
  });
  app.all(['/api/dashboard-widgets', '/api/dashboard/widgets'], (req, res) => dashboardWidgetsHandler(req, res));
  app.all('/api/tasks', (req, res) => tasksHandler(req, res));
}

async function mountFrontendRoutes(frontendRouter: express.Router) {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    frontendRouter.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    frontendRouter.use(express.static(distPath));
    frontendRouter.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
}

async function startServer() {
  const app = express();
  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : NaN;
  const PORT = (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : Number(process.env.PORT)) || 3000;

  // Set Permissions-Policy header to allow Geolocation
  app.use((_req, res, next) => {
    res.setHeader("Permissions-Policy", "geolocation=(self)");
    next();
  });

  // Middleware to parse JSON bodies
  app.use(express.json({ limit: "50mb" }));

  const apiRouter = express.Router();
  const frontendRouter = express.Router();

  let apiReadyPromise: Promise<void> | null = null;
  const ensureApiReady = () => {
    if (!apiReadyPromise) {
      apiReadyPromise = mountApiRoutes(apiRouter).catch((err) => {
        console.error("Failed to initialize API routes:", err);
        apiReadyPromise = null;
        throw err;
      });
    }
    return apiReadyPromise;
  };

  const frontendReadyPromise = mountFrontendRoutes(frontendRouter).catch((err) => {
    console.error("Failed to initialize frontend middleware:", err);
    throw err;
  });

  // Warm API routes right after frontend middleware initializes so cold boot serves port 3000 faster
  frontendReadyPromise.finally(() => {
    setTimeout(() => {
      ensureApiReady().catch(() => {});
    }, 50);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use(async (req, res, next) => {
    if (
      req.path.startsWith('/api/') ||
      req.path === '/api' ||
      req.path.startsWith('/.well-known/') ||
      req.path === '/auth/callback'
    ) {
      try {
        await ensureApiReady();
      } catch (err: any) {
        return res.status(500).json({ status: 'error', message: err?.message || 'API initialization failed' });
      }
    }
    next();
  });
  app.use(apiRouter);

  app.use(async (_req, res, next) => {
    try {
      await frontendReadyPromise;
    } catch (err: any) {
      return res.status(500).send(err?.message || 'Frontend initialization failed');
    }
    next();
  });
  app.use(frontendRouter);

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
// Trigger Vercel deployment: Tue Aug 25 01:12:41 AM UTC 2026
