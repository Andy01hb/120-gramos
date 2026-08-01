import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'customer' | 'employee' | 'admin';

/** Roles que pueden entrar al panel. */
export type StaffRole = Extract<UserRole, 'employee' | 'admin'>;

export interface AppUser {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  pushToken: string | null;
  createdAt: Timestamp | Date;
}

// ── Product options ──────────────────────────────────────────────────────────
export type OptionType = 'single' | 'boolean';

export interface ProductOption {
  id: string;
  question: string;
  type: OptionType;
  choices: string[];     // for 'single' type
  extraPrice: number;    // added when boolean="Sí" or for the single group
  required: boolean;
}

// ── Home sections ─────────────────────────────────────────────────────────────
export interface HomeSection {
  id: string;
  title: string;
  icon?: string;            // emoji shown before the title (fallback if no iconImageUrl)
  iconImageUrl?: string | null; // PNG icon shown before the title (takes priority over emoji)
  iconSize?: number;        // icon size in px (PNG and emoji), default 26
  color?: string;           // hex background color of the box, e.g. '#C8960A'
  titleColor?: string;      // hex color of the title text
  titleFont?: string;       // font key (see lib/fonts FONT_OPTIONS), undefined = default
  titleSize?: number;       // title font size in px, default 20
  imageUrl: string | null;  // floating drink image
  productIds: string[];
  order: number;
}

// ── Menu ─────────────────────────────────────────────────────────────────────
export type MenuCategory = string;

export interface MenuItem {
  id: string;
  name: string;
  description?: string;
  category: MenuCategory;
  price: number;
  available: boolean;
  isFeatured: boolean;
  isFavorite: boolean;
  sortOrder: number;
  imageUrl: string | null;
  options: ProductOption[];
}

// ── Orders ───────────────────────────────────────────────────────────────────
export interface OptionSelection {
  optionId: string;
  question: string;
  answer: string;
  extraPrice: number;
}

export interface OrderItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  selections: OptionSelection[];
}

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

export type PaymentMethod = 'stripe' | 'clip' | 'cash';

export interface Order {
  id: string;
  /**
   * Dueño de la cuenta que puede ver este pedido en su historial (regla
   * `resource.data.userId == request.auth.uid`). `null` en los pedidos de
   * mostrador: el cliente de mostrador no tiene cuenta, y el uid de quien
   * cobró NO debe ir aquí (ver `createdBy`) — si lo hiciera, el empleado
   * "sería dueño" de cada venta que procesa y podría releerlas para
   * siempre, incluidas las ya `completed`/`cancelled`.
   */
  userId: string | null;
  /**
   * Uid del empleado o de la dueña que capturó el pedido en caja (POS).
   * No otorga acceso de lectura por sí solo: no aparece en las reglas de
   * `orders`. Ausente en pedidos de la app/web, donde el cliente es quien paga.
   */
  createdBy?: string;
  userName: string;
  items: OrderItem[];
  subtotal: number;
  status: OrderStatus;
  paymentIntentId: string;
  paymentStatus: 'pending' | 'paid' | 'failed';
  /** How the order was paid. Older orders without this field are Stripe (app/web). */
  paymentMethod?: PaymentMethod;
  /** Clip PinPad request id (only for counter card orders). */
  clipRequestId?: string;
  /** Amount actually captured by Clip (may include tip). */
  amountPaid?: number;
  /** Last 4 digits of the card, when paid via Clip terminal. */
  cardLastDigits?: string;
  notes: string | null;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
}

// ── Stand / horario ───────────────────────────────────────────────────────────
export interface DaySchedule {
  closed: boolean;
  open: string;   // "HH:MM" 24h
  close: string;  // "HH:MM" 24h
}

export interface StandSettings {
  /** 'manual' = el admin abre/cierra a mano; 'auto' = según el horario. */
  mode: 'manual' | 'auto';
  /** Estado abierto/cerrado cuando mode === 'manual'. */
  isOpen: boolean;
  /** Override para forzar cerrado en modo automático (festivos, etc.). */
  forceClosed?: boolean;
  /** Horario semanal. 7 entradas, índice 0 = Domingo (JS getDay). */
  schedule?: DaySchedule[];
  location?: string;
  closedMessage?: string;
  updatedAt?: Timestamp | Date;
}

// ── Auditoría de pedidos ──────────────────────────────────────────────────────
export interface OrderEvent {
  at: Timestamp | Date;
  by: string;          // uid de quien actuó
  byName: string;      // nombre al momento del evento
  from: OrderStatus;
  to: OrderStatus;
  reason?: string;     // obligatorio en cancelaciones
  expiresAt: Timestamp | Date;
}

// ── Agregados diarios ─────────────────────────────────────────────────────────
export interface DailyStats {
  date: string;        // YYYY-MM-DD en America/Mexico_City
  totalOrders: number;
  totalRevenue: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byPaymentMethod: Partial<Record<PaymentMethod, number>>;
  updatedAt: Timestamp | Date;
}
