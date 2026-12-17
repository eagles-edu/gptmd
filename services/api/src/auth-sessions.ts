import { createHash } from 'node:crypto'
import type { Pool } from 'pg'

export interface AuthSessionIdentity {
  subjectId: string
  tenantId?: string
  email?: string
}

export interface StoredAuthSession extends AuthSessionIdentity {
  expiresAt: Date
  csrfTokenHash: string
}

export interface AuthSessionStore {
  create(input: {
    sessionToken: string
    csrfToken: string
    identity: AuthSessionIdentity
    expiresAt: Date
    previousSessionToken?: string
  }): Promise<void>
  get(sessionToken: string): Promise<StoredAuthSession | null>
  revoke(sessionToken: string): Promise<void>
  check(): Promise<void>
}

export function hashAuthSessionSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function createPostgresAuthSessionStore(pool: Pool): AuthSessionStore {
  return {
    async create(input) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        if (input.previousSessionToken) {
          await client.query(
            `UPDATE gptmd_auth_sessions
             SET revoked_at = now()
             WHERE session_token_hash = $1 AND revoked_at IS NULL`,
            [hashAuthSessionSecret(input.previousSessionToken)]
          )
        }
        await client.query(
          `INSERT INTO gptmd_auth_sessions
             (session_token_hash, csrf_token_hash, subject_id, tenant_id, email, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            hashAuthSessionSecret(input.sessionToken),
            hashAuthSessionSecret(input.csrfToken),
            input.identity.subjectId,
            input.identity.tenantId ?? null,
            input.identity.email ?? null,
            input.expiresAt
          ]
        )
        await client.query('DELETE FROM gptmd_auth_sessions WHERE expires_at <= now() OR revoked_at < now() - interval \'1 day\'')
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }
    },
    async get(sessionToken) {
      const result = await pool.query<{
        subject_id: string
        tenant_id: string | null
        email: string | null
        expires_at: Date
        csrf_token_hash: string
      }>(
        `SELECT subject_id, tenant_id, email, expires_at, csrf_token_hash
         FROM gptmd_auth_sessions
         WHERE session_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
        [hashAuthSessionSecret(sessionToken)]
      )
      const row = result.rows[0]
      if (!row) return null
      return {
        subjectId: row.subject_id,
        ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
        ...(row.email ? { email: row.email } : {}),
        expiresAt: row.expires_at,
        csrfTokenHash: row.csrf_token_hash
      }
    },
    async revoke(sessionToken) {
      await pool.query(
        `UPDATE gptmd_auth_sessions
         SET revoked_at = now()
         WHERE session_token_hash = $1 AND revoked_at IS NULL`,
        [hashAuthSessionSecret(sessionToken)]
      )
    },
    async check() {
      await pool.query('SELECT session_token_hash FROM gptmd_auth_sessions LIMIT 0')
    }
  }
}
