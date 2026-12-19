import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import './App.css'

const API = '/api'

type Product = {
  id: number
  name: string
  description: string
  category: string
  price: number
  stock: number
  image_url?: string | null
}

type CartItem = {
  product_id: number
  name: string
  price: number
  quantity: number
  stock: number
  image_url?: string | null
  line_total: number
}

type User = {
  id: number
  name: string
  email: string
  role?: string
}

type OrderItem = {
  id: number
  order_id: number
  product_id: number | null
  product_name: string
  quantity: number
  unit_price: number
}

type Order = {
  id: number
  user_id: number
  total: number
  status: string
  created_at: string
  updated_at: string
  items: OrderItem[]
}

type HealthComponent = {
  component: string
  status: 'healthy' | 'unhealthy'
  latencyMs: number
  details?: string
}

type HealthStatus = {
  status: 'healthy' | 'degraded'
  timestamp: string
  uptimeSeconds: number
  components: HealthComponent[]
}

type OrderResultState =
  | { ok: true; order: Order; requestId: string }
  | { ok: false; code: string; message: string; requestId: string }

type Page = 'home' | 'shop' | 'product' | 'cart' | 'checkout' | 'order-result' | 'orders'

class ApiError extends Error {
  status: number
  code: string
  requestId: string

  constructor(message: string, status: number, code: string, requestId: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<{ data: T; requestId: string }> {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  })

  const headerRequestId = response.headers.get('X-Request-Id') ?? ''
  const rawText = await response.text()
  let parsed: Record<string, unknown> | null = null

  if (rawText) {
    try {
      const candidate: unknown = JSON.parse(rawText)
      if (candidate && typeof candidate === 'object') {
        parsed = candidate as Record<string, unknown>
      }
    } catch {
      parsed = null
    }
  }

  const bodyRequestId = typeof parsed?.requestId === 'string' ? parsed.requestId : ''
  const requestId = bodyRequestId || headerRequestId

  if (!response.ok) {
    const errObj =
      parsed?.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>)
        : null
    const code = typeof errObj?.code === 'string' ? errObj.code : `HTTP_${response.status}`
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      `Request failed (${response.status})`
    throw new ApiError(message, response.status, code, requestId)
  }

  if (parsed === null) {
    throw new ApiError(
      'Server returned a non-JSON response.',
      response.status,
      'INVALID_RESPONSE',
      requestId
    )
  }

  return { data: parsed as T, requestId }
}

const money = (n: number) =>
  `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

function formatOrderDate(value: string): string {
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const icons: Record<string, string> = {
  Electronics: '⌁',
  Fashion: '✳',
  Accessories: '◈',
  Sports: '⚡',
  Lifestyle: '◇',
  default: '✦',
}

function ProductImage({
  src,
  alt,
  category,
}: {
  src?: string | null
  alt: string
  category: string
}) {
  const [failed, setFailed] = useState(false)

  if (!src || failed) {
    return <span className="product-icon-fallback">{icons[category] || icons.default}</span>
  }

  return <img src={src} alt={alt} onError={() => setFailed(true)} />
}

function ProductCard({
  product,
  onSelect,
  onAdd,
}: {
  product: Product
  onSelect: (product: Product) => void
  onAdd: (product: Product) => void
}) {
  return (
    <article className="product-card" data-testid={`product-card-${product.id}`}>
      <button
        type="button"
        className="product-open"
        onClick={() => onSelect(product)}
      >
        <div className="product-image">
          <ProductImage
            key={product.image_url ?? product.category}
            src={product.image_url}
            alt={product.name}
            category={product.category}
          />
          <span className="stock-tag">{product.stock > 0 ? 'IN STOCK' : 'SOLD OUT'}</span>
        </div>
      </button>
      <div className="product-info">
        <span className="product-category">{product.category}</span>
        <button type="button" className="product-open" onClick={() => onSelect(product)}>
          <h3>{product.name}</h3>
        </button>
        <p>{product.description}</p>
        <div className="product-bottom">
          <strong>{money(product.price)}</strong>
          <button
            type="button"
            data-testid={`add-to-cart-${product.id}`}
            disabled={product.stock <= 0}
            onClick={() => onAdd(product)}
          >
            + Add
          </button>
        </div>
      </div>
    </article>
  )
}

function isMobileWebKitCohort(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  return /iPhone|iPod/i.test(ua) && /AppleWebKit/i.test(ua) && !/CriOS|Chrome|FxiOS/i.test(ua)
}

function App() {
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [user, setUser] = useState<User | null>(null)
  const [token, setToken] = useState(() => localStorage.getItem('nightmart_token') || '')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [page, setPage] = useState<Page>('home')
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [detailQty, setDetailQty] = useState(1)
  const [modal, setModal] = useState('')
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [healthError, setHealthError] = useState(false)
  const [shippingName, setShippingName] = useState('')
  const [shippingAddress, setShippingAddress] = useState('')
  const [shippingCity, setShippingCity] = useState('')
  const [shippingPostal, setShippingPostal] = useState('')
  const [checkoutError, setCheckoutError] = useState('')
  const [orderResult, setOrderResult] = useState<OrderResultState | null>(null)

  const loadProducts = useCallback(async () => {
    try {
      const { data } = await request<{ products: Product[]; categories: string[] }>('/products')
      setProducts(data.products || [])
      setCategories(data.categories || [])
    } catch (e) {
      setMessage((e as Error).message)
    }
  }, [])

  const loadHealth = useCallback(async () => {
    try {
      const { data } = await request<HealthStatus>('/health')
      setHealth(data)
      setHealthError(false)
    } catch {
      setHealth(null)
      setHealthError(true)
    }
  }, [])

  const loadCart = useCallback(async (auth: string) => {
    if (!auth) {
      setCart([])
      return
    }
    try {
      const { data } = await request<{ items: CartItem[] }>('/cart', {}, auth)
      setCart(data.items || [])
    } catch {
      setCart([])
    }
  }, [])

  const loadOrders = useCallback(async (auth: string) => {
    if (!auth) {
      setOrders([])
      return
    }
    try {
      const { data } = await request<{ orders: Order[] }>('/checkout/orders', {}, auth)
      setOrders(data.orders || [])
    } catch (e) {
      setMessage((e as Error).message)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    request<{ products: Product[]; categories: string[] }>('/products')
      .then(({ data }) => {
        if (cancelled) return
        setProducts(data.products || [])
        setCategories(data.categories || [])
      })
      .catch((e: Error) => {
        if (cancelled) return
        setMessage(e.message)
      })

    request<HealthStatus>('/health')
      .then(({ data }) => {
        if (cancelled) return
        setHealth(data)
        setHealthError(false)
      })
      .catch(() => {
        if (cancelled) return
        setHealth(null)
        setHealthError(true)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!token) return
    let cancelled = false

    request<{ user: User }>('/auth/me', {}, token)
      .then(({ data }) => {
        if (cancelled) return
        setUser(data.user)
        setShippingName((prev) => prev || data.user.name)
        void loadCart(token)
      })
      .catch(() => {
        if (cancelled) return
        localStorage.removeItem('nightmart_token')
        setToken('')
        setUser(null)
        setCart([])
        setOrders([])
      })

    return () => {
      cancelled = true
    }
  }, [token, loadCart])

  const filtered = useMemo(
    () =>
      products.filter(
        (p) =>
          (category === 'All' || p.category === category) &&
          `${p.name} ${p.description}`.toLowerCase().includes(search.toLowerCase())
      ),
    [products, category, search]
  )

  const openProduct = useCallback((product: Product) => {
    setSelectedProduct(product)
    setDetailQty(1)
    setPage('product')
    setMessage('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const addToCart = useCallback(
    async (product: Product, quantity = 1) => {
      if (!token) {
        setModal('auth')
        setMessage('Please sign in to add items to your cart.')
        return
      }
      try {
        const { data } = await request<{ items: CartItem[] }>(
          '/cart/items',
          {
            method: 'POST',
            body: JSON.stringify({ productId: product.id, quantity }),
          },
          token
        )
        setCart(data.items || [])
        setMessage(`${product.name} added to your cart!`)
      } catch (e) {
        setMessage((e as Error).message)
      }
    },
    [token]
  )

  const updateQuantity = async (id: number, quantity: number) => {
    try {
      const res =
        quantity <= 0
          ? await request<{ items: CartItem[] }>(`/cart/items/${id}`, { method: 'DELETE' }, token)
          : await request<{ items: CartItem[] }>(
              `/cart/items/${id}`,
              { method: 'PATCH', body: JSON.stringify({ quantity }) },
              token
            )
      setCart(res.data.items || [])
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const count = cart.reduce((sum, item) => sum + item.quantity, 0)

  const authenticate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setMessage('')
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register'
      const body = authMode === 'login' ? { email, password } : { name, email, password }
      const { data } = await request<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      localStorage.setItem('nightmart_token', data.token)
      setUser(data.user)
      setShippingName((prev) => prev || data.user.name)
      setToken(data.token)
      setModal('')
      setPassword('')
      setMessage(`Welcome ${data.user.name}!`)
    } catch (e) {
      setMessage((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const logout = async () => {
    if (token) {
      try {
        await request('/auth/logout', { method: 'POST' }, token)
      } catch {
        // Proceed with local sign-out even if server session is already gone.
      }
    }
    localStorage.removeItem('nightmart_token')
    setToken('')
    setUser(null)
    setCart([])
    setOrders([])
    setOrderResult(null)
    setCheckoutError('')
    setShippingName('')
    setShippingAddress('')
    setShippingCity('')
    setShippingPostal('')
    setPage('home')
    setMessage('You have been signed out.')
  }

  const placeOrder = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!token) {
      setModal('auth')
      return
    }
    if (!cart.length) return

    if (
      shippingName.trim().length < 2 ||
      shippingAddress.trim().length < 5 ||
      shippingCity.trim().length < 2 ||
      shippingPostal.trim().length < 4
    ) {
      setCheckoutError('Please complete all shipping address fields.')
      return
    }

    setCheckoutError('')
    setLoading(true)
    try {
      const { data, requestId } = await request<{ order: Order }>(
        '/checkout',
        { method: 'POST' },
        token
      )
      // INC-001 (CHECKOUT-MOBILE-001): Mobile WebKit regression reading `createdAt`
      // instead of `created_at` after checkout response.
      if (isMobileWebKitCohort()) {
        const orderPayload = data.order as unknown as { createdAt: string }
        const normalized = orderPayload.createdAt.replace(' ', 'T')
        if (!normalized) {
          throw new Error('Missing mobile checkout timestamp.')
        }
      }
      setCart([])
      setOrderResult({ ok: true, order: data.order, requestId })
      setPage('order-result')
      setMessage(`Order #${data.order.id} confirmed successfully!`)
      void loadProducts()
      void loadOrders(token)
    } catch (err) {
      if (err instanceof TypeError) {
        console.error('[INC-001][CHECKOUT-MOBILE-001] Checkout confirmation crashed:', err.message)
      }
      const apiErr = err instanceof ApiError ? err : null
      setOrderResult({
        ok: false,
        code: apiErr?.code ?? 'CHECKOUT_FAILED',
        message: apiErr?.message ?? ((err as Error).message || 'Checkout failed.'),
        requestId: apiErr?.requestId ?? '',
      })
      setPage('order-result')
      setMessage(apiErr?.message ?? 'Checkout failed.')
    } finally {
      setLoading(false)
    }
  }

  const navigate = (target: Page) => {
    setPage(target)
    setMessage('')
    setCheckoutError('')
    if (target === 'orders' && token) void loadOrders(token)
    if (target === 'home') void loadHealth()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const healthyCount = health?.components.filter((c) => c.status === 'healthy').length ?? 0
  const totalComponents = health?.components.length ?? 0
  const healthClass = healthError ? 'unavailable' : health?.status === 'healthy' ? 'healthy' : 'degraded'
  const healthLabel = healthError
    ? 'Service status unavailable'
    : health
      ? `API ${health.status} · ${healthyCount}/${totalComponents} checks passing`
      : 'Checking service health...'

  return (
    <div className="app">
      <div className="announcement">✦ FREE SHIPPING ON ORDERS ABOVE ₹999 ✦</div>

      <header className="navbar">
        <button type="button" className="brand" onClick={() => navigate('home')}>
          <span className="brand-icon">N</span> NIGHT<span>MART.</span>
        </button>
        <nav>
          <button type="button" className={page === 'home' ? 'active' : ''} onClick={() => navigate('home')}>
            Home
          </button>
          <button type="button" className={page === 'shop' || page === 'product' ? 'active' : ''} onClick={() => navigate('shop')}>
            Shop
          </button>
          <button type="button" className={page === 'orders' ? 'active' : ''} onClick={() => navigate('orders')}>
            Orders
          </button>
        </nav>
        <div className="nav-actions">
          {user ? (
            <button type="button" className="user-button" onClick={() => void logout()}>
              ↗ {user.name.split(' ')[0]} · Logout
            </button>
          ) : (
            <button
              type="button"
              className="login-button"
              onClick={() => {
                setAuthMode('login')
                setModal('auth')
              }}
            >
              Sign In
            </button>
          )}
          <button type="button" className="cart-button" data-testid="nav-cart" onClick={() => navigate('cart')}>
            BAG <span>{count}</span>
          </button>
        </div>
      </header>

      {message && (
        <div className="toast" role="status" onClick={() => setMessage('')}>
          {message} <b>×</b>
        </div>
      )}

      {page === 'home' && (
        <>
          <section className="hero">
            <div className="hero-content">
              <span className="eyebrow">✦ THE NIGHT IS YOURS</span>
              <div>
                <div className="health-badge" data-testid="health-badge">
                  <span className={`health-dot ${healthClass}`}></span>
                  <span>{healthLabel}</span>
                </div>
              </div>
              <h1>
                Shop beyond
                <br />
                the <span>ordinary.</span>
              </h1>
              <p>
                Discover products that match your lifestyle. Quality picks, exceptional value,
                delivered to your doorstep.
              </p>
              <button type="button" className="primary-btn" onClick={() => navigate('shop')}>
                EXPLORE COLLECTION <span>↗</span>
              </button>
              <div className="hero-stats">
                <div>
                  <strong>{products.length}+</strong>
                  <small>Products</small>
                </div>
                <div>
                  <strong>24/7</strong>
                  <small>Shopping</small>
                </div>
                <div>
                  <strong>100%</strong>
                  <small>Convenience</small>
                </div>
              </div>
            </div>
            <div className="hero-art">
              <div className="orb orb-one"></div>
              <div className="orb orb-two"></div>
              <div className="hero-product">✦</div>
              <span className="floating-label label-one">NIGHTMART / 001</span>
              <span className="floating-label label-two">YOUR NEXT FAVOURITE.</span>
            </div>
          </section>

          <section className="categories section">
            <div className="section-heading">
              <div>
                <span className="eyebrow">CURATED FOR YOU</span>
                <h2>Explore categories</h2>
              </div>
            </div>
            <div className="category-grid">
              {categories.map((c, i) => (
                <button
                  type="button"
                  key={c}
                  className="category-card"
                  onClick={() => {
                    setCategory(c)
                    navigate('shop')
                  }}
                >
                  <span>{icons[c] || ['◈', '✳', '⚡', '◇'][i % 4]}</span>
                  <strong>{c}</strong>
                  <small>EXPLORE ↗</small>
                </button>
              ))}
            </div>
          </section>

          <section className="section featured">
            <div className="section-heading">
              <div>
                <span className="eyebrow">HANDPICKED COLLECTION</span>
                <h2>Trending right now.</h2>
              </div>
              <button type="button" className="text-link" onClick={() => navigate('shop')}>
                VIEW ALL PRODUCTS ↗
              </button>
            </div>
            <div className="product-grid">
              {products.slice(0, 4).map((p) => (
                <ProductCard key={p.id} product={p} onSelect={openProduct} onAdd={(prod) => void addToCart(prod, 1)} />
              ))}
            </div>
          </section>

          <section className="promo">
            <span className="eyebrow">THE NIGHTMART EXPERIENCE</span>
            <h2>
              Good finds. Better prices.
              <br />
              <span>Zero compromises.</span>
            </h2>
            <button type="button" className="primary-btn" onClick={() => navigate('shop')}>
              SHOP NOW ↗
            </button>
          </section>
        </>
      )}

      {page === 'shop' && (
        <main className="section page-content">
          <span className="eyebrow">THE COLLECTION</span>
          <h1 className="page-title">
            Find your <span>next favourite.</span>
          </h1>
          <div className="shop-tools">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products..."
              aria-label="Search products"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filter by category"
            >
              <option value="All">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <p className="result-count">{filtered.length} PRODUCTS FOUND</p>
          <div className="product-grid">
            {filtered.map((p) => (
              <ProductCard key={p.id} product={p} onSelect={openProduct} onAdd={(prod) => void addToCart(prod, 1)} />
            ))}
          </div>
          {!filtered.length && (
            <div className="empty">
              <span>◇</span>
              <h2>No products found</h2>
              <p>Try a different search or category.</p>
            </div>
          )}
        </main>
      )}

      {page === 'product' && selectedProduct && (
        <main className="section page-content" data-testid="product-details">
          <button type="button" className="secondary-btn" onClick={() => navigate('shop')}>
            ← Back to Shop
          </button>
          <div className="detail-layout">
            <div className="detail-image">
              <ProductImage
                key={selectedProduct.image_url ?? selectedProduct.category}
                src={selectedProduct.image_url}
                alt={selectedProduct.name}
                category={selectedProduct.category}
              />
            </div>
            <div className="detail-panel">
              <span className="product-category">{selectedProduct.category}</span>
              <h1>{selectedProduct.name}</h1>
              <p>{selectedProduct.description}</p>
              <div className="detail-price">{money(selectedProduct.price)}</div>
              <div className="detail-stock">
                {selectedProduct.stock > 0
                  ? `${selectedProduct.stock} unit(s) in stock`
                  : 'Currently out of stock'}
              </div>
              <div className="detail-actions">
                <div className="quantity">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <b>{detailQty}</b>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={detailQty >= selectedProduct.stock}
                    onClick={() => setDetailQty((q) => Math.min(selectedProduct.stock, q + 1))}
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  className="primary-btn"
                  data-testid="detail-add-to-cart"
                  disabled={selectedProduct.stock <= 0}
                  onClick={() => void addToCart(selectedProduct, detailQty)}
                >
                  + ADD TO BAG ↗
                </button>
              </div>
            </div>
          </div>
        </main>
      )}

      {page === 'cart' && (
        <main className="section page-content">
          <span className="eyebrow">YOUR SELECTION</span>
          <h1 className="page-title">
            Shopping <span>bag.</span>
          </h1>
          {!cart.length ? (
            <div className="empty">
              <span>◇</span>
              <h2>Your bag is empty.</h2>
              <p>Looks like you haven't added anything yet.</p>
              <button type="button" className="primary-btn" onClick={() => navigate('shop')}>
                START SHOPPING ↗
              </button>
            </div>
          ) : (
            <div className="cart-layout">
              <div className="cart-items">
                {cart.map((item) => (
                  <div className="cart-item" key={item.product_id}>
                    <div className="cart-thumb">
                      <ProductImage
                        key={item.image_url ?? item.name}
                        src={item.image_url}
                        alt={item.name}
                        category="default"
                      />
                    </div>
                    <div className="cart-detail">
                      <span>PRODUCT</span>
                      <h3>{item.name}</h3>
                      <strong>{money(item.price)}</strong>
                    </div>
                    <div className="quantity">
                      <button type="button" onClick={() => void updateQuantity(item.product_id, item.quantity - 1)}>
                        −
                      </button>
                      <b>{item.quantity}</b>
                      <button
                        type="button"
                        disabled={item.quantity >= item.stock}
                        onClick={() => void updateQuantity(item.product_id, item.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                    <strong>{money(item.price * item.quantity)}</strong>
                    <button
                      type="button"
                      className="remove"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => void updateQuantity(item.product_id, 0)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <aside className="summary">
                <span className="eyebrow">ORDER SUMMARY</span>
                <h2>Your total</h2>
                <div>
                  <span>Subtotal ({count} items)</span>
                  <b>{money(subtotal)}</b>
                </div>
                <div>
                  <span>Shipping</span>
                  <b>{subtotal >= 999 ? 'FREE' : '₹0 (demo)'}</b>
                </div>
                <div className="total">
                  <span>Total</span>
                  <strong>{money(subtotal)}</strong>
                </div>
                <button
                  type="button"
                  className="primary-btn full"
                  data-testid="proceed-to-checkout"
                  onClick={() => navigate('checkout')}
                >
                  PROCEED TO CHECKOUT ↗
                </button>
                <small>Secure demo checkout · Stock verified at purchase</small>
              </aside>
            </div>
          )}
        </main>
      )}

      {page === 'checkout' && (
        <main className="section page-content" data-testid="checkout-page">
          <span className="eyebrow">MOCK CHECKOUT</span>
          <h1 className="page-title">
            Shipping <span>details.</span>
          </h1>
          {!cart.length ? (
            <div className="empty">
              <span>◇</span>
              <h2>Your bag is empty.</h2>
              <button type="button" className="primary-btn" onClick={() => navigate('shop')}>
                START SHOPPING ↗
              </button>
            </div>
          ) : (
            <div className="checkout-layout">
              <form className="checkout-form" onSubmit={(e) => void placeOrder(e)}>
                <p className="demo-note">
                  Demo environment: no real payment is collected or charged.
                </p>
                <label>
                  Full name
                  <input
                    required
                    minLength={2}
                    data-testid="shipping-name"
                    value={shippingName}
                    onChange={(e) => setShippingName(e.target.value)}
                    placeholder="NightMart Test Customer"
                  />
                </label>
                <label>
                  Street address
                  <input
                    required
                    minLength={5}
                    data-testid="shipping-address"
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    placeholder="123 Demo Street"
                  />
                </label>
                <div className="form-row">
                  <label>
                    City
                    <input
                      required
                      minLength={2}
                      data-testid="shipping-city"
                      value={shippingCity}
                      onChange={(e) => setShippingCity(e.target.value)}
                      placeholder="Bengaluru"
                    />
                  </label>
                  <label>
                    Postal code
                    <input
                      required
                      minLength={4}
                      data-testid="shipping-postal"
                      value={shippingPostal}
                      onChange={(e) => setShippingPostal(e.target.value)}
                      placeholder="560001"
                    />
                  </label>
                </div>
                {checkoutError && <p className="form-error">{checkoutError}</p>}
                <div className="result-actions">
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => navigate('cart')}
                  >
                    ← Back to Bag
                  </button>
                  <button
                    type="submit"
                    className="primary-btn"
                    data-testid="place-order"
                    disabled={loading}
                  >
                    {loading ? 'PROCESSING...' : 'PLACE ORDER ↗'}
                  </button>
                </div>
              </form>
              <aside className="summary">
                <span className="eyebrow">ORDER SUMMARY</span>
                <h2>{count} item(s)</h2>
                {cart.map((item) => (
                  <div key={item.product_id}>
                    <span>
                      {item.name} × {item.quantity}
                    </span>
                    <b>{money(item.price * item.quantity)}</b>
                  </div>
                ))}
                <div>
                  <span>Shipping</span>
                  <b>{subtotal >= 999 ? 'FREE' : '₹0 (demo)'}</b>
                </div>
                <div className="total">
                  <span>Total</span>
                  <strong>{money(subtotal)}</strong>
                </div>
              </aside>
            </div>
          )}
        </main>
      )}

      {page === 'order-result' && orderResult && (
        <main className="section page-content" data-testid="order-result">
          <span className="eyebrow">ORDER STATUS</span>
          <h1 className="page-title">
            {orderResult.ok ? (
              <>
                Order <span>confirmed.</span>
              </>
            ) : (
              <>
                Checkout <span>failed.</span>
              </>
            )}
          </h1>
          <div className={`result-card ${orderResult.ok ? 'success' : 'failure'}`}>
            {orderResult.ok ? (
              <>
                <span className="order-status" data-testid="result-status">
                  {orderResult.order.status}
                </span>
                <h2>Order #{orderResult.order.id}</h2>
                <p className="meta-line">
                  Date: {formatOrderDate(orderResult.order.created_at)}
                </p>
                <div className="result-items">
                  {orderResult.order.items.map((item) => (
                    <div className="result-item-row" key={item.id}>
                      <span>
                        {item.product_name} × {item.quantity}
                      </span>
                      <strong>{money(item.unit_price * item.quantity)}</strong>
                    </div>
                  ))}
                </div>
                <p className="detail-price">{money(orderResult.order.total)}</p>
                {orderResult.requestId && (
                  <p className="meta-line">
                    Request ID: <code data-testid="result-request-id">{orderResult.requestId}</code>
                  </p>
                )}
                <div className="result-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => navigate('orders')}
                  >
                    VIEW ORDER HISTORY ↗
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => navigate('shop')}
                  >
                    Continue Shopping
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="order-status" data-testid="result-error-code">
                  {orderResult.code}
                </span>
                <h2>Unable to place order</h2>
                <p>{orderResult.message}</p>
                <p className="meta-line">Your cart items have been preserved.</p>
                {orderResult.requestId && (
                  <p className="meta-line">
                    Request ID: <code data-testid="result-request-id">{orderResult.requestId}</code>
                  </p>
                )}
                <div className="result-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => navigate('checkout')}
                  >
                    RETRY CHECKOUT ↗
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => navigate('cart')}
                  >
                    Back to Bag
                  </button>
                </div>
              </>
            )}
          </div>
        </main>
      )}

      {page === 'orders' && (
        <main className="section page-content">
          <span className="eyebrow">YOUR ACCOUNT</span>
          <h1 className="page-title">
            Order <span>history.</span>
          </h1>
          {!user ? (
            <div className="empty">
              <h2>Sign in to view your orders.</h2>
              <button type="button" className="primary-btn" onClick={() => setModal('auth')}>
                SIGN IN ↗
              </button>
            </div>
          ) : orders.length === 0 ? (
            <div className="empty">
              <span>◇</span>
              <h2>No orders yet.</h2>
              <p>Your purchases will appear here.</p>
              <button type="button" className="primary-btn" onClick={() => navigate('shop')}>
                EXPLORE SHOP ↗
              </button>
            </div>
          ) : (
            <div className="orders-list">
              {orders.map((order) => (
                <article className="order-card" key={order.id}>
                  <div>
                    <span className="eyebrow">ORDER #{order.id}</span>
                    <h3>{formatOrderDate(order.created_at)}</h3>
                  </div>
                  <div>
                    {order.items.map((item) => (
                      <p key={item.id}>
                        {item.product_name} × {item.quantity}
                      </p>
                    ))}
                  </div>
                  <strong>{money(order.total)}</strong>
                  <span className="order-status">{order.status}</span>
                </article>
              ))}
            </div>
          )}
        </main>
      )}

      <footer>
        <div className="footer-top">
          <div className="brand">
            <span className="brand-icon">N</span> NIGHT<span>MART.</span>
          </div>
          <p>Discover more. Live better. Shop smarter.</p>
          <button type="button" onClick={() => navigate('shop')}>
            EXPLORE THE STORE ↗
          </button>
        </div>
        <div className="footer-bottom">
          <span>© 2026 NIGHTMART. ALL RIGHTS RESERVED.</span>
          <span>BUILT FOR THE NEXT GENERATION.</span>
        </div>
      </footer>

      {modal === 'auth' && (
        <div className="modal-backdrop" onClick={() => setModal('')}>
          <form className="auth-modal" onSubmit={(e) => void authenticate(e)} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close" aria-label="Close modal" onClick={() => setModal('')}>
              ×
            </button>
            <span className="eyebrow">WELCOME TO NIGHTMART</span>
            <h2>{authMode === 'login' ? 'Welcome back.' : 'Create your account.'}</h2>
            <p>{authMode === 'login' ? 'Sign in to continue shopping.' : 'Join us and discover something new.'}</p>
            {authMode === 'register' && (
              <input
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
              />
            )}
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
            />
            <input
              required
              minLength={authMode === 'register' ? 8 : 1}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
            />
            <button type="submit" className="primary-btn full" disabled={loading}>
              {loading ? 'PLEASE WAIT...' : authMode === 'login' ? 'SIGN IN ↗' : 'CREATE ACCOUNT ↗'}
            </button>
            <p className="switch-auth">
              {authMode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'login' ? 'register' : 'login')
                  setMessage('')
                }}
              >
                {authMode === 'login' ? 'Register' : 'Sign in'}
              </button>
            </p>
          </form>
        </div>
      )}
    </div>
  )
}

export default App