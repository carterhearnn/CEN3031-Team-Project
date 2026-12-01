const currencySymbols = new Map([
  ['US$', 'USD'], ['CA$', 'CAD'], ['C$', 'CAD'], ['AU$', 'AUD'], ['A$', 'AUD'],
  ['R$', 'BRL'], ['S$', 'SGD'], ['€', 'EUR'], ['£', 'GBP'], ['₹', 'INR'],
])
const currencyToken = '[A-Z]{3}|US\\$|CA\\$|AU\\$|[CASR]\\$|[$€£₹¥￥]'
const amountPattern = new RegExp(`^(?:(${currencyToken})\\s*)?(\\d[\\d.,\\s’']*)(?:\\s*(${currencyToken}))?$`, 'i')

export function parsePrice(value, currency, localCurrency) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const amount = String(value).trim()
  if (amount.length > 40) return null
  const match = amountPattern.exec(amount)
  if (!match) return null
  const [, prefix, rawNumber, suffix] = match
  // A bare $ can mean several currencies. Use the offer's currency or the storefront's locale.
  const explicitCurrency = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency.trim())
    ? currency.trim().toUpperCase() : null
  const embeddedCurrency = [prefix, suffix].filter(Boolean).map((symbol) => {
    const normalized = symbol.toUpperCase()
    return currencySymbols.get(normalized) || (/^[A-Z]{3}$/.test(normalized) ? normalized : explicitCurrency || localCurrency)
  })
  const currencies = new Set([explicitCurrency, ...embeddedCurrency].filter(Boolean))
  // Conflicting labels leave us without a reliable currency for this amount.
  if (currencies.size > 1) return null
  const finalCurrency = [...currencies][0] || localCurrency || null
  const number = rawNumber.trim().replace(/[\s’']/g, ' ')
  // Support both 1,299.50 and 1.299,50, with consistent grouping before the decimal.
  const decimal = /([,.])(\d{1,2})$/.exec(number)
  const whole = decimal ? number.slice(0, decimal.index) : number
  if (!/^\d+$/.test(whole) && !/^\d{1,3}([., ])\d{3}(?:\1\d{3})*$/.test(whole)) return null
  if (decimal && whole.includes(decimal[1])) return null
  const price = Number(`${whole.replace(/[., ]/g, '')}${decimal ? `.${decimal[2]}` : ''}`)
  if (!Number.isFinite(price) || price > Number.MAX_SAFE_INTEGER / 100) return null
  return { price: String(price), currency: finalCurrency }
}

function values(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value]
}

function hasType(value, type) {
  return values(value?.['@type']).some((name) => typeof name === 'string' && name.split(/[/:]/).at(-1).toLowerCase() === type)
}

export function readStructuredData($, pageUrl) {
  const nodes = new Map()
  const products = []
  const mainEntities = []
  const queue = []
  // Retailers can embed large graphs that include recommendations and other page data.
  const maxNodes = 3000
  function identifier(value) {
    if (typeof value !== 'string' || !value || value.length > 4096) return null
    try {
      return new URL(value, pageUrl).href
    } catch {
      return null
    }
  }
  // Shops put machine-readable product and offer data in JSON-LD script tags.
  $('script[type="application/ld+json"]').each((index, element) => {
    if (index >= 50) return false
    try {
      queue.push(JSON.parse($(element).text()))
    } catch {
      // Malformed structured data does not discard other tags.
    }
  })
  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index]
    if (!node || typeof node !== 'object') continue
    if (!Array.isArray(node)) {
      const id = identifier(node['@id'])
      if (id && Object.keys(node).length > 1) nodes.set(id, { ...nodes.get(id), ...node })
      if (hasType(node, 'product')) products.push(node)
      if (node.mainEntity && !hasType(node, 'product')) {
        mainEntities.push(...values(node.mainEntity).slice(0, maxNodes - mainEntities.length))
      }
    }
    for (const child of Object.values(node)) {
      if (queue.length >= maxNodes) break
      if (child && typeof child === 'object') queue.push(child)
    }
  }
  // Offers and images can refer to a separate entry by @id, for example "#offer".
  function resolve(node) {
    const id = identifier(typeof node === 'string' ? node : node?.['@id'])
    const match = nodes.get(id)
    return match ? { ...match, ...(typeof node === 'object' ? node : {}) } : node
  }
  function matchesPage(node) {
    const url = identifier(typeof node === 'string' ? node : node?.['@id'] || node?.url)
    return url?.split('#')[0] === pageUrl.split('#')[0]
  }
  // The page may list several products. Look for the one it names as its main item.
  const mainProduct = mainEntities.map((node) => resolve(node)).find((node) => hasType(node, 'product'))
  const uniqueProducts = [...new Set(products.map((product) => nodes.get(identifier(product['@id'])) || product))]
  const matchingProducts = uniqueProducts.filter((node) => !node.isVariantOf &&
    [node.url, node['@id'], node.mainEntityOfPage].some(matchesPage))
  const product = mainProduct || (matchingProducts.length === 1 ? matchingProducts[0] : null) ||
    (uniqueProducts.length === 1 ? uniqueProducts[0] : null)
  return { product, resolve, matchesPage }
}

export function structuredImages(value, resolve) {
  return values(value).flatMap((entry) => {
    const image = resolve(entry)
    if (typeof image === 'string') return [image]
    return [image?.contentUrl, image?.url].filter((candidate) => typeof candidate === 'string')
  })
}

function restrictedPrice(offer) {
  // Member rates, quantity discounts, and installments may differ from the general price.
  return offer.validForMemberTier || offer.eligibleCustomerType || offer.eligibleQuantity || offer.referenceQuantity ||
    offer.billingDuration || offer.priceComponentType || (offer.priceType &&
      !/(^|[/:])(SalePrice|RegularPrice)$/i.test(offer.priceType))
}

function uniquePrice(prices) {
  // Leave this price source blank when two plausible offers disagree.
  const [first, ...others] = prices.filter(Boolean)
  return first && others.every(({ price, currency }) => price === first.price && currency === first.currency) ? first : null
}

export function structuredPrice(structured, localCurrency) {
  const { product, resolve, matchesPage } = structured
  const offers = values(product?.offers).map((offer) => resolve(offer))
    .filter((offer) => offer && typeof offer === 'object' && !restrictedPrice(offer))
  // If an offer points to this exact page, prefer it over offers for other pages.
  const matchingOffers = offers.filter((offer) => matchesPage(offer.url))
  return uniquePrice((matchingOffers.length ? matchingOffers : offers).map((offer) => {
    const exact = parsePrice(offer.price, offer.priceCurrency, localCurrency)
    if (exact) return exact
    const specifications = values(offer.priceSpecification).map((specification) => resolve(specification))
      .filter((specification) => specification && typeof specification === 'object' && !restrictedPrice(specification))
    const saleSpecifications = specifications.filter(({ priceType }) => /(^|[/:])SalePrice$/i.test(priceType || ''))
    const specified = uniquePrice((saleSpecifications.length ? saleSpecifications : specifications).map((specification) =>
      parsePrice(specification.price, specification.priceCurrency || offer.priceCurrency, localCurrency)))
    if (specified) return specified
    // A range gives us an exact amount only when the bounds agree or it describes one offer.
    const low = parsePrice(offer.lowPrice, offer.priceCurrency, localCurrency)
    const high = parsePrice(offer.highPrice, offer.priceCurrency, localCurrency)
    return low && (high?.price === low.price || (!offer.highPrice && Number(offer.offerCount) === 1)) ? low : null
  }))
}
