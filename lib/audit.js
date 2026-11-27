import crypto from 'node:crypto';

export function requestActor(req) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
    return { ip, fingerprint: crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 12) };
}

export async function logAudit(db, { action, actor = 'admin', target = null, detail = null, ip = null }) {
    try {
        await db.collection('audit_logs').insertOne({
            action: String(action || 'unknown'),
            actor: String(actor || 'admin'),
            target: target ?? null,
            detail: detail ?? null,
            ip: ip ?? null,
            createdAt: new Date()
        });
    } catch (error) {
        console.error('Gagal mencatat audit log:', error);
    }
}

export async function auditAction(db, req, action, { target = null, detail = null } = {}) {
    const { ip, fingerprint } = requestActor(req);
    return logAudit(db, {
        action,
        actor: `admin:${fingerprint}`,
        target,
        detail,
        ip
    });
}
