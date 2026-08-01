export type UserRole = 'customer' | 'employee' | 'admin';

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

export type PaymentMethod = 'stripe' | 'clip' | 'cash';
