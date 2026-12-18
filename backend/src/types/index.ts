export type UserRole = "customer" | "admin";

export interface PublicUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

export interface UserRow extends PublicUser {
  password_hash: string;
}

export interface ProductRow {
  id: number;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  image_url: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface CartItemDetail {
  id: number;
  product_id: number;
  name: string;
  category: string;
  price: number;
  stock: number;
  image_url: string | null;
  quantity: number;
  line_total: number;
}

export interface CartResponse {
  cart_id: number;
  user_id: number;
  items: CartItemDetail[];
  subtotal: number;
  total_items: number;
}

export interface OrderItemRow {
  id: number;
  order_id: number;
  product_id: number | null;
  product_name: string;
  quantity: number;
  unit_price: number;
}

export interface OrderRow {
  id: number;
  user_id: number;
  total: number;
  status:
    | "pending"
    | "confirmed"
    | "processing"
    | "shipped"
    | "delivered"
    | "cancelled";
  created_at: string;
  updated_at: string;
}

export interface OrderWithItems extends OrderRow {
  items: OrderItemRow[];
}

export interface AuthenticatedSession {
  sessionIdHash: string;
  user: PublicUser;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      startTimeMs: number;
      auth?: AuthenticatedSession;
    }
  }
}

export {};