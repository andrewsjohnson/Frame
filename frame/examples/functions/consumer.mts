import { label, subtotal, type FrameItem } from './lib/index.mjs'

const cart: FrameItem[] = [{ price: 375, quantity: 2 }, { price: 125, quantity: 1 }]
const total: number = subtotal(cart)
if (total !== 875 || label('Cart', cart) !== 'Cart: 875 cents') throw Error('Unexpected total')
console.log(label('Cart', cart))

// Compile-time checks. These calls must never run.
if (false) {
  // @ts-expect-error Price must be a number.
  subtotal([{ price: '375', quantity: 2 }])
  // @ts-expect-error Label requires both inputs.
  label('Cart')
}
