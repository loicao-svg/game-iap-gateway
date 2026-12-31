import crypto from 'crypto';

export function generateApiKey(): { rawApiKey: string; apiKeyHash: string } {
  const rawApiKey = `iap_live_${crypto.randomBytes(24).toString('hex')}`;
  const apiKeyHash = hashApiKey(rawApiKey);
  return { rawApiKey, apiKeyHash };
}

export function hashApiKey(rawApiKey: string): string {
  return crypto.createHash('sha256').update(rawApiKey).digest('hex');
}