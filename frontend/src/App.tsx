import { useEffect, useMemo, useState } from 'react'
import './App.css'

const API = '/api'

type Product = {
  id: number
  name: string
  description: string
  category: string
  price: number
  stock: number
  image_url?: string
}

type CartItem = {
  product_id: number
  name: string
  price: number
  quantity: number
  stock: number
  image_url?: string
  line_total: number
}

type User = { id: number; name: string; email: string }

async function request(path: string, options: RequestInit = {}, token?: string) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.message || data.error?.message || 'Something went wrong')
  return data
}

const money = (n: number) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

const icons: Record<string, string> = {
  Electronics: '⌁', Fashion: '✳', Accessories: '◈',
  Sports: '⚡', Lifestyle: '◇', default: '✦',
}

function App() {
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [user, setUser] = useState<User | null>(null)
  const [token, setToken] = useState(localStorage.getItem('nightmart_token') || '')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [page, setPage] = useState('home')
  const [modal, setModal] = useState('')
  const [authMode, setAuthMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [orders, setOrders] = useState<any[]>([])

  const loadProducts = async () => {
    try {
      const data = await request('/products')
      setProducts(data.products || [])
      setCategories(data.categories || [])
    } catch (e) { setMessage((e as Error).message) }
  }

  const loadCart = async (auth = token) => {
    if (!auth) { setCart([]); return }
    try {
      const data = await request('/cart', {}, auth)
      setCart(data.items || [])
    } catch { setCart([]) }
  }

  useEffect(() => { void loadProducts() }, [])

  useEffect(() => {
    if (!token) return
    request('/auth/me', {}, token)
      .then(data => { setUser(data.user); void loadCart(token) })
      .catch(() => {
        localStorage.removeItem('nightmart_token')
        setToken('')
        setUser(null)
      })
  }, [token])

  const filtered = useMemo(() => products.filter(p =>
    (category === 'All' || p.category === category) &&
    `${p.name} ${p.description}`.toLowerCase().includes(search.toLowerCase())
  ), [products, category, search])

  const addToCart = async (product: Product) => {
    if (!token) { setModal('auth'); setMessage('Please sign in to add items to your cart.'); return }
    try {
      await request('/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id, quantity: 1 }),
      }, token)
      await loadCart()
      setMessage(`${product.name} added to your cart!`)
    } catch (e) { setMessage((e as Error).message) }
  }

  const updateQuantity = async (id: number, quantity: number) => {
    try {
      if (quantity <= 0) {
        await request(`/cart/items/${id}`, { method: 'DELETE' }, token)
      } else {
        await request(`/cart/items/${id}`, {
          method: 'PATCH', body: JSON.stringify({ quantity }),
        }, token)
      }
      await loadCart()
    } catch (e) { setMessage((e as Error).message) }
  }

  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const count = cart.reduce((sum, item) => sum + item.quantity, 0)

  const authenticate = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setMessage('')
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register'
      const body = authMode === 'login'
        ? { email, password }
        : { name, email, password }
      const data = await request(endpoint, {
        method: 'POST', body: JSON.stringify(body),
      })
      localStorage.setItem('nightmart_token', data.token)
      setUser(data.user)
      setToken(data.token)
      setModal('')
      setPassword('')
      setMessage(`Welcome ${data.user.name}!`)
      await loadCart(data.token)
    } catch (e) {
      setMessage((e as Error).message)
    } finally { setLoading(false) }
  }

  const logout = async () => {
    try { await request('/auth/logout', { method: 'POST' }, token) } catch {}
    localStorage.removeItem('nightmart_token')
    setToken('')
    setUser(null)
    setCart([])
    setPage('home')
    setMessage('You have been signed out.')
  }

  const checkout = async () => {
    if (!token) { setModal('auth'); return }
    if (!cart.length) return
    setLoading(true)
    try {
      const data = await request('/checkout', { method: 'POST' }, token)
      setCart([])
      setMessage(`Order #${data.order.id} confirmed successfully!`)
      setPage('orders')
      await loadOrders()
    } catch (e) { setMessage((e as Error).message) }
    finally { setLoading(false) }
  }

  const loadOrders = async () => {
    try {
      const data = await request('/checkout/orders', {}, token)
      setOrders(data.orders || [])
    } catch (e) { setMessage((e as Error).message) }
  }

  const navigate = (target: string) => {
    setPage(target)
    setMessage('')
    if (target === 'orders' && token) void loadOrders()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const ProductCard = ({ product }: { product: Product }) => (
    <article className="product-card">
      <div className="product-image">
        {product.image_url
          ? <img src={product.image_url} alt={product.name} />
          : <span>{icons[product.category] || icons.default}</span>}
        <span className="stock-tag">{product.stock > 0 ? 'IN STOCK' : 'SOLD OUT'}</span>
      </div>
      <div className="product-info">
        <span className="product-category">{product.category}</span>
        <h3>{product.name}</h3>
        <p>{product.description}</p>
        <div className="product-bottom">
          <strong>{money(product.price)}</strong>
          <button disabled={product.stock <= 0} onClick={() => void addToCart(product)}>
            + Add
          </button>
        </div>
      </div>
    </article>
  )

  return (
    <div className="app">
      <div className="announcement">✦ FREE SHIPPING ON ORDERS ABOVE ₹999 ✦</div>

      <header className="navbar">
        <button className="brand" onClick={() => navigate('home')}>
          <span className="brand-icon">N</span> NIGHT<span>MART.</span>
        </button>
        <nav>
          <button className={page === 'home' ? 'active' : ''} onClick={() => navigate('home')}>Home</button>
          <button className={page === 'shop' ? 'active' : ''} onClick={() => navigate('shop')}>Shop</button>
          <button className={page === 'orders' ? 'active' : ''} onClick={() => navigate('orders')}>Orders</button>
        </nav>
        <div className="nav-actions">
          {user ? <button className="user-button" onClick={logout}>↗ {user.name.split(' ')[0]} · Logout</button>
            : <button className="login-button" onClick={() => { setAuthMode('login'); setModal('auth') }}>Sign In</button>}
          <button className="cart-button" onClick={() => navigate('cart')}>
            BAG <span>{count}</span>
          </button>
        </div>
      </header>

      {message && <div className="toast" onClick={() => setMessage('')}>{message} <b>×</b></div>}

      {page === 'home' && <>
        <section className="hero">
          <div className="hero-content">
            <span className="eyebrow">✦ THE NIGHT IS YOURS</span>
            <h1>Shop beyond<br />the <span>ordinary.</span></h1>
            <p>Discover products that match your lifestyle. Quality picks, exceptional value, delivered to your doorstep.</p>
            <button className="primary-btn" onClick={() => navigate('shop')}>EXPLORE COLLECTION <span>↗</span></button>
            <div className="hero-stats">
              <div><strong>{products.length}+</strong><small>Products</small></div>
              <div><strong>24/7</strong><small>Shopping</small></div>
              <div><strong>100%</strong><small>Convenience</small></div>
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
          <div className="section-heading"><div><span className="eyebrow">CURATED FOR YOU</span><h2>Explore categories</h2></div></div>
          <div className="category-grid">
            {categories.map((c, i) => <button key={c} className="category-card" onClick={() => { setCategory(c); navigate('shop') }}>
              <span>{icons[c] || ['◈', '✳', '⚡', '◇'][i % 4]}</span><strong>{c}</strong><small>EXPLORE ↗</small>
            </button>)}
          </div>
        </section>

        <section className="section featured">
          <div className="section-heading">
            <div><span className="eyebrow">HANDPICKED COLLECTION</span><h2>Trending right now.</h2></div>
            <button className="text-link" onClick={() => navigate('shop')}>VIEW ALL PRODUCTS ↗</button>
          </div>
          <div className="product-grid">
            {products.slice(0, 4).map(p => <ProductCard key={p.id} product={p} />)}
          </div>
        </section>
        <section className="promo">
          <span className="eyebrow">THE NIGHTMART EXPERIENCE</span>
          <h2>Good finds. Better prices.<br /><span>Zero compromises.</span></h2>
          <button className="primary-btn" onClick={() => navigate('shop')}>SHOP NOW ↗</button>
        </section>
      </>}

      {page === 'shop' && <main className="section page-content">
        <span className="eyebrow">THE COLLECTION</span><h1 className="page-title">Find your <span>next favourite.</span></h1>
        <div className="shop-tools">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search products..." />
          <select value={category} onChange={e => setCategory(e.target.value)}>
            <option value="All">All categories</option>
            {categories.map(c => <option key={c}>{c}</option>)}
          </select>
        </div>
        <p className="result-count">{filtered.length} PRODUCTS FOUND</p>
        <div className="product-grid">{filtered.map(p => <ProductCard key={p.id} product={p} />)}</div>
        {!filtered.length && <div className="empty"><span>◇</span><h2>No products found</h2><p>Try a different search or category.</p></div>}
      </main>}

      {page === 'cart' && <main className="section page-content">
        <span className="eyebrow">YOUR SELECTION</span><h1 className="page-title">Shopping <span>bag.</span></h1>
        {!cart.length ? <div className="empty"><span>◇</span><h2>Your bag is empty.</h2><p>Looks like you haven't added anything yet.</p><button className="primary-btn" onClick={() => navigate('shop')}>START SHOPPING ↗</button></div> :
          <div className="cart-layout">
            <div className="cart-items">{cart.map(item => <div className="cart-item" key={item.product_id}>
              <div className="cart-thumb">{item.image_url ? <img src={item.image_url} alt={item.name} /> : '✦'}</div>
              <div className="cart-detail"><span>PRODUCT</span><h3>{item.name}</h3><strong>{money(item.price)}</strong></div>
              <div className="quantity"><button onClick={() => void updateQuantity(item.product_id, item.quantity - 1)}>−</button><b>{item.quantity}</b><button disabled={item.quantity >= item.stock} onClick={() => void updateQuantity(item.product_id, item.quantity + 1)}>+</button></div>
              <strong>{money(item.price * item.quantity)}</strong>
              <button className="remove" onClick={() => void updateQuantity(item.product_id, 0)}>×</button>
            </div>)}</div>
            <aside className="summary"><span className="eyebrow">ORDER SUMMARY</span><h2>Your total</h2><div><span>Subtotal ({count} items)</span><b>{money(subtotal)}</b></div><div><span>Shipping</span><b>{subtotal >= 999 ? 'FREE' : 'Calculated at checkout'}</b></div><div className="total"><span>Total</span><strong>{money(subtotal)}</strong></div><button className="primary-btn full" onClick={() => void checkout()} disabled={loading}>{loading ? 'PROCESSING...' : 'PLACE ORDER ↗'}</button><small>Secure checkout · Stock verified at purchase</small></aside>
          </div>}
      </main>}

      {page === 'orders' && <main className="section page-content">
        <span className="eyebrow">YOUR ACCOUNT</span><h1 className="page-title">Order <span>history.</span></h1>
        {!user ? <div className="empty"><h2>Sign in to view your orders.</h2><button className="primary-btn" onClick={() => setModal('auth')}>SIGN IN ↗</button></div> :
          orders.length === 0 ? <div className="empty"><span>◇</span><h2>No orders yet.</h2><p>Your purchases will appear here.</p><button className="primary-btn" onClick={() => navigate('shop')}>EXPLORE SHOP ↗</button></div> :
          <div className="orders-list">{orders.map(order => <article className="order-card" key={order.id}>
            <div><span className="eyebrow">ORDER #{order.id}</span><h3>{new Date(order.created_at).toLocaleDateString()}</h3></div>
            <div>{order.items.map((item: any) => <p key={item.id}>{item.product_name} × {item.quantity}</p>)}</div>
            <strong>{money(order.total)}</strong><span className="order-status">{order.status}</span>
          </article>)}</div>}
      </main>}

      <footer>
        <div className="footer-top"><div className="brand"><span className="brand-icon">N</span> NIGHT<span>MART.</span></div><p>Discover more. Live better. Shop smarter.</p><button onClick={() => navigate('shop')}>EXPLORE THE STORE ↗</button></div>
        <div className="footer-bottom"><span>© 2026 NIGHTMART. ALL RIGHTS RESERVED.</span><span>BUILT FOR THE NEXT GENERATION.</span></div>
      </footer>

      {modal === 'auth' && <div className="modal-backdrop" onClick={() => setModal('')}>
        <form className="auth-modal" onSubmit={authenticate} onClick={e => e.stopPropagation()}>
          <button type="button" className="modal-close" onClick={() => setModal('')}>×</button>
          <span className="eyebrow">WELCOME TO NIGHTMART</span>
          <h2>{authMode === 'login' ? 'Welcome back.' : 'Create your account.'}</h2>
          <p>{authMode === 'login' ? 'Sign in to continue shopping.' : 'Join us and discover something new.'}</p>
          {authMode === 'register' && <input required minLength={2} value={name} onChange={e => setName(e.target.value)} placeholder="Full name" />}
          <input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email address" />
          <input required minLength={authMode === 'register' ? 8 : 1} type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" />
          <button className="primary-btn full" disabled={loading}>{loading ? 'PLEASE WAIT...' : authMode === 'login' ? 'SIGN IN ↗' : 'CREATE ACCOUNT ↗'}</button>
          <p className="switch-auth">{authMode === 'login' ? "Don't have an account?" : 'Already have an account?'} <button type="button" onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setMessage('') }}>{authMode === 'login' ? 'Register' : 'Sign in'}</button></p>
        </form>
      </div>}
    </div>
  )
}

export default App
