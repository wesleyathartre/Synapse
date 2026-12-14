import assert from 'node:assert/strict';
import { signWebhook, verifyWebhookSignature, isDeliveryStatus, DELIVERY_STATUS_LABEL } from '../src/lib/tre';

// 1. Assinatura HMAC e verificação com timingSafeEqual
const secret = 'segredo-teste-123';
const rawBody = JSON.stringify({ evento_id: 'evt-1', pedido_id: 'pol-1', status: 'ENTREGUE' });
const now = Date.now();
const ts = String(now);
const sig = signWebhook(secret, ts, rawBody);

assert.equal(verifyWebhookSignature(secret, ts, sig, rawBody, now).ok, true, 'assinatura válida deve passar');
assert.equal(verifyWebhookSignature(secret, ts, sig + '0', rawBody, now).ok, false, 'assinatura alterada deve falhar');
assert.equal(verifyWebhookSignature(secret, ts, sig, rawBody + ' ', now).ok, false, 'corpo alterado deve falhar');
assert.equal(verifyWebhookSignature(secret, String(now - 10 * 60 * 1000), sig, rawBody, now).ok, false, 'timestamp expirado deve falhar');
assert.equal(verifyWebhookSignature(undefined, ts, sig, rawBody, now).ok, false, 'sem segredo deve falhar');

// 2. Vocabulário único de status Synapse <-> TRE
for (const s of ['AGUARDANDO_ROTA', 'EM_ROTA', 'SAIU_PARA_ENTREGA', 'ENTREGUE', 'ENTREGA_PARCIAL', 'OCORRENCIA', 'CANCELADA']) {
  assert.equal(isDeliveryStatus(s), true, `status ${s} válido`);
  assert.ok(DELIVERY_STATUS_LABEL[s], `rótulo para ${s}`);
}
assert.equal(isDeliveryStatus('DESCONHECIDO'), false, 'status inválido deve retornar false');

console.log('TEST_TRE_SYNAPSE_OK');
