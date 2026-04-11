# rn-ecom-app

Full-featured React Native e-commerce starter app with product catalog, cart, checkout, and payment gateway integration.

## Features
- Product catalog with search and filters
- Shopping cart with persistent storage
- Checkout flow with address management
- Payment integration (Stripe, PromptPay)
- Order tracking
- Push notifications for order status
- Dark/Light theme support

## Tech Stack
- React Native 0.74+
- TypeScript
- Zustand (state management)
- React Navigation v6
- Stripe React Native SDK
- NativeWind

## Database Schema

```sql
CREATE TABLE products (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku         VARCHAR(100) NOT NULL UNIQUE,
  name        VARCHAR(255) NOT NULL,
  description TEXT,
  price       DECIMAL(10,2) NOT NULL,
  stock       INT DEFAULT 0,
  images      JSON,
  category_id BIGINT UNSIGNED,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_number   VARCHAR(50) NOT NULL UNIQUE,
  user_id        BIGINT UNSIGNED NOT NULL,
  status         ENUM('pending','confirmed','shipped','delivered','cancelled') DEFAULT 'pending',
  total_amount   DECIMAL(10,2) NOT NULL,
  shipping_addr  JSON NOT NULL,
  payment_method VARCHAR(50),
  payment_status ENUM('unpaid','paid','refunded') DEFAULT 'unpaid',
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE order_items (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id   BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  qty        INT NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE cart_items (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  qty        INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_product (user_id, product_id)
);
```

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET    | /api/v1/products | List products (filter/search/paginate) |
| GET    | /api/v1/products/:id | Get product detail |
| GET    | /api/v1/cart | Get current cart |
| POST   | /api/v1/cart/items | Add item to cart |
| PUT    | /api/v1/cart/items/:id | Update cart item qty |
| DELETE | /api/v1/cart/items/:id | Remove cart item |
| POST   | /api/v1/orders | Create order from cart |
| GET    | /api/v1/orders | List user orders |
| GET    | /api/v1/orders/:id | Get order detail |
| POST   | /api/v1/payments/intent | Create Stripe payment intent |
| POST   | /api/v1/payments/confirm | Confirm payment |

## Quick Start
```bash
./init.sh
npm install
npx react-native run-ios
```
