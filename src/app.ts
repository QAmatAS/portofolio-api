import { randomUUID } from 'node:crypto'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import cors from 'cors'
import express, { type NextFunction, type Request, type Response } from 'express'
import { Resend } from 'resend'

/**
 * Portfolio contact API.
 *
 * Vercel detects this file (src/app.ts) and runs the exported app as a
 * serverless Express function. `src/local.ts` starts a normal HTTP listener
 * for local development and other hosts.
 */

const app = express()

const resendKey = process.env.RESEND_API_KEY?.trim()
const contactTo = (process.env.CONTACT_TO ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const contactFrom = process.env.CONTACT_FROM?.trim() || 'Portfolio <onboarding@resend.dev>'
const isVercel = Boolean(process.env.VERCEL)
const resend = resendKey ? new Resend(resendKey) : null
const emailReady = Boolean(resend && contactTo.length)

// Leave CORS_ORIGIN empty to allow any origin (this is a public contact API),
// or set a comma-separated allow-list such as https://yourdomain.com.
const originSetting = process.env.CORS_ORIGIN?.trim()
const allowAnyOrigin = !originSetting || originSetting === '*'
const allowedOrigins = allowAnyOrigin
  ? []
  : originSetting
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)

app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(express.json({ limit: '32kb' }))
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowAnyOrigin || allowedOrigins.includes(origin)) {
        return callback(null, true)
      }
      return callback(null, false)
    },
  }),
)

/* ---------------- Simple in-memory rate limiting ---------------- */

type RateEntry = { count: number; resetAt: number }
const rateLimits = new Map<string, RateEntry>()
const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_MAX = 5

function contactRateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = req.ip ?? 'unknown'
  const now = Date.now()
  const entry = rateLimits.get(key)

  if (!entry || entry.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return next()
  }

  if (entry.count >= RATE_MAX) {
    return res
      .status(429)
      .json({ error: 'Too many messages from this address. Please try again in a little while.' })
  }

  entry.count += 1
  return next()
}

setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of rateLimits) {
    if (entry.resetAt <= now) rateLimits.delete(key)
  }
}, RATE_WINDOW_MS).unref()

/* ---------------- Routes ---------------- */

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), emailConfigured: emailReady })
})

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

async function saveLocally(record: Record<string, unknown>) {
  const dataDir = path.resolve(process.cwd(), 'data')
  await mkdir(dataDir, { recursive: true })
  await appendFile(path.join(dataDir, 'messages.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')
}

app.post('/api/contact', contactRateLimiter, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  const honeypot = typeof body.website === 'string' ? body.website.trim() : ''

  // Silently accept bot submissions caught by the honeypot.
  if (honeypot) return res.status(201).json({ ok: true })

  if (!name || name.length > 80) {
    return res.status(400).json({ error: 'Please add your name (80 characters max).' })
  }
  if (!emailPattern.test(email) || email.length > 200) {
    return res.status(400).json({ error: 'That email address doesn’t look quite right.' })
  }
  if (message.length < 10 || message.length > 4000) {
    return res
      .status(400)
      .json({ error: 'Please write a message between 10 and 4000 characters.' })
  }

  const safeName = name.replaceAll(/[\r\n]+/g, ' ')
  const record = {
    id: randomUUID(),
    name,
    email,
    message,
    receivedAt: new Date().toISOString(),
    ip: req.ip,
  }

  if (resend && contactTo.length) {
    try {
      const { error } = await resend.emails.send({
        from: contactFrom,
        to: contactTo,
        replyTo: email,
        subject: `Portfolio message from ${safeName}`,
        text: `${message}\n\n— ${name} <${email}>`,
        html: `
          <div style="font-family: ui-sans-serif, system-ui, sans-serif; line-height: 1.6; color: #202733;">
            <h2 style="margin: 0 0 12px;">New portfolio message</h2>
            <p style="margin: 0 0 4px;"><strong>From:</strong> ${escapeHtml(name)} &lt;${escapeHtml(email)}&gt;</p>
            <p style="margin: 0 0 16px; white-space: pre-wrap;">${escapeHtml(message)}</p>
            <hr style="border: none; border-top: 1px solid #e8e3ec;" />
            <p style="color: #5b6573; font-size: 12px; margin: 12px 0 0;">Reply directly to this email to answer.</p>
          </div>
        `,
      })

      if (error) {
        console.error('Resend rejected the message:', error)
        return res
          .status(502)
          .json({ error: 'Could not send your message right now. Please email me directly.' })
      }

      return res.status(201).json({ ok: true })
    } catch (error) {
      console.error('Failed to send email:', error)
      return res
        .status(502)
        .json({ error: 'Could not send your message right now. Please email me directly.' })
    }
  }

  // Local development / self-hosting: keep a JSONL copy on disk.
  // (Vercel has an ephemeral filesystem, so we refuse instead of pretending.)
  if (!isVercel) {
    try {
      await saveLocally(record)
      return res.status(201).json({ ok: true })
    } catch (error) {
      console.error('Failed to save contact message:', error)
      return res.status(500).json({ error: 'Could not send your message. Please try again.' })
    }
  }

  console.error(
    'Contact form is not configured: set RESEND_API_KEY and CONTACT_TO in the Vercel project.',
  )
  return res.status(503).json({
    error: 'The contact form is not configured yet. Please email me directly for now.',
  })
})

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error)
  console.error(error)
  res.status(500).json({ error: 'Something went wrong on our end.' })
})

export default app
