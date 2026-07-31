import * as admin from 'firebase-admin';
if (!admin.apps.length) {
  admin.initializeApp();
}

export { createPaymentIntent } from './createPaymentIntent';
export { stripeWebhook } from './stripeWebhook';
export { notifyOrderReady } from './notifyOrderReady';
export { createCounterOrder } from './createCounterOrder';
export { clipWebhook } from './clipWebhook';
export { syncRoleClaim } from './syncRoleClaim';
export { setStripeConfig } from './setStripeConfig';
export { advanceOrderStatus } from './advanceOrderStatus';
export { cancelOrder } from './cancelOrder';
export { createEmployee, setUserRole } from './manageUsers';
export { aggregateOrderStats } from './aggregateOrderStats';
export { reconcileDailyStats } from './reconcileDailyStats';
