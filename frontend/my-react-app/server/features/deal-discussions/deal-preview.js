import { lookup as dnsLookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import { brotliDecompress, gunzip, inflate } from 'node:zlib'
import { load, loadBuffer } from 'cheerio'
import { imageSize } from 'image-size'
import ipaddr from 'ipaddr.js'
import { parsePrice, readStructuredData, structuredImages, structuredPrice } from './product-metadata.js'

const MAX_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 10000
const MAX_REDIRECTS = 5

// The Amazon storefront gives us a currency for prices that use a bare $ sign.
const AMAZON_CURRENCIES = new Map([
  ['amazon.com', 'USD'], ['amazon.ca', 'CAD'], ['amazon.com.mx', 'MXN'], ['amazon.com.br', 'BRL'], ['amazon.co.uk', 'GBP'],
  ['amazon.de', 'EUR'], ['amazon.fr', 'EUR'], ['amazon.it', 'EUR'], ['amazon.es', 'EUR'], ['amazon.nl', 'EUR'],
  ['amazon.se', 'SEK'], ['amazon.pl', 'PLN'], ['amazon.com.be', 'EUR'], ['amazon.ie', 'EUR'], ['amazon.co.jp', 'JPY'],
  ['amazon.in', 'INR'], ['amazon.com.au', 'AUD'], ['amazon.sg', 'SGD'], ['amazon.ae', 'AED'], ['amazon.sa', 'SAR'], ['amazon.com.tr', 'TRY'],
])
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const unzip = {
  gzip: promisify(gunzip),
  deflate: promisify(inflate),
  br: promisify(brotliDecompress),
}

export class PreviewError extends Error {
  constructor(message, status = 422) {
    super(message)
    this.name = 'PreviewError'
    this.status = status
  }
}

// Product links come from users. Keep requests on public internet addresses.
export function isPublicAddress(value) {
  try {
    if (value.includes('%')) return false
    const address = ipaddr.process(value)
    if (address.range() !== 'unicast') return false
    // Only currently allocated global IPv6 unicast space is eligible.
    return address.kind() === 'ipv4' || address.match(ipaddr.parseCIDR('2000::/3'))
  } catch {
    return false
  }
}

export function validatePreviewUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) {
    throw new PreviewError('Enter a valid public product link.', 400)
  }
  let url
  try {
    url = new URL(value)
  } catch {
    throw new PreviewError('Enter a valid public product link.', 400)
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
    !hostname || hostname === 'localhost' || hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') || hostname.endsWith('.internal') ||
    (isIP(hostname) && !isPublicAddress(hostname))) {
    throw new PreviewError('Use a public http or https product link.', 400)
  }
  // Fragments are handled by the browser. Strip them so links to the same page share a cache entry.
  url.hash = ''
  return url
}

async function resolvePublicAddress(url, resolve, deadline) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(hostname)) return { address: hostname, family: isIP(hostname) }
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new PreviewError('The website took too long to respond.', 504)
  let timer
  let addresses
  try {
    addresses = await Promise.race([
      resolve(hostname, { all: true, verbatim: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new PreviewError('The website took too long to respond.', 504)), remaining)
      }),
    ])
  } catch (error) {
    if (error instanceof PreviewError) throw error
    throw new PreviewError('The product website could not be reached.')
  } finally {
    clearTimeout(timer)
  }
  // Reject mixed public/private answers as well as private-only DNS responses.
  if (!Array.isArray(addresses) || !addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new PreviewError('Use a public http or https product link.', 400)
  }
  return addresses.find(({ family }) => family === 4) || addresses[0]
}

function requestPage(url, address, { deadline, maxBytes, request, image = false }) {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer
    let response
    let req
    // A timeout and a network error can arrive together. Clean up once for both.
    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) {
        response?.destroy()
        req?.destroy()
        reject(error instanceof PreviewError ? error : new PreviewError('The product website could not be read.'))
      } else {
        resolve(result)
      }
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      finish(new PreviewError('The website took too long to respond.', 504))
      return
    }
    const requester = request || (url.protocol === 'https:' ? https.request : http.request)
    // Connect to the IP we checked and keep the shop's hostname for TLS and the Host header.
    const pinnedLookup = (_hostname, options, callback) => {
      if (typeof options === 'function') callback = options
      if (options?.all) callback(null, [address])
      else callback(null, address.address, address.family)
    }
    try {
      req = requester(url, {
        method: 'GET',
        agent: false,
        family: address.family,
        lookup: pinnedLookup,
        maxHeaderSize: 32768,
        headers: {
          'User-Agent': 'GatorByte-LinkPreview/1.0',
          Accept: image ? 'image/jpeg,image/png,image/webp,image/gif;q=0.9' : 'text/html,application/xhtml+xml;q=0.9',
          'Accept-Encoding': 'identity',
        },
      }, (res) => {
        response = res
        response.on('error', finish)
        if (settled) {
          response.destroy()
          return
        }
        if (REDIRECTS.has(response.statusCode)) {
          const location = response.headers.location
          response.destroy()
          finish(null, { location })
          return
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          finish(new PreviewError('This website did not allow a product preview.'))
          return
        }
        const type = String(response.headers['content-type'] || '').toLowerCase()
        const validType = image ? /^image\/(jpeg|png|webp|gif)(?:;|$)/.test(type) : /^text\/html(?:;|$)|^application\/xhtml\+xml(?:;|$)/.test(type)
        if (!validType) {
          finish(new PreviewError(image ? 'A product thumbnail is unavailable.' : 'This link does not return a product webpage.'))
          return
        }
        const contentLength = Number(response.headers['content-length'])
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          finish(new PreviewError('This webpage is too large to preview.'))
          return
        }
        const encoding = String(response.headers['content-encoding'] || 'identity').toLowerCase().trim()
        if (encoding !== 'identity' && !unzip[encoding]) {
          finish(new PreviewError('This website uses an unsupported response format.'))
          return
        }
        // Measure bytes as they arrive too. Servers can omit the content-length header.
        let bytes = 0
        const chunks = []
        response.on('data', (chunk) => {
          if (settled) return
          bytes += chunk.length
          if (bytes > maxBytes) finish(new PreviewError('This webpage is too large to preview.'))
          else chunks.push(chunk)
        })
        response.on('aborted', () => finish(new PreviewError('The product website stopped responding.')))
        response.on('end', async () => {
          if (settled) return
          try {
            // A small compressed response can grow quite large when unpacked.
            const raw = Buffer.concat(chunks)
            const html = encoding === 'identity' ? raw : await unzip[encoding](raw, { maxOutputLength: maxBytes })
            if (html.length > maxBytes) throw new PreviewError('This webpage is too large to preview.')
            const charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(type)?.[1]
            finish(null, { html, charset })
          } catch {
            finish(new PreviewError('This webpage could not be decoded within preview limits.'))
          }
        })
      })
      req.on('error', finish)
      timer = setTimeout(() => finish(new PreviewError('The website took too long to respond.', 504)), remaining)
      req.end()
    } catch (error) {
      finish(error)
    }
  })
}

export async function fetchPreviewHtml(value, options = {}) {
  // DNS, the response body, and any redirects all share one time limit.
  const deadline = options.deadline ?? Date.now() + (options.timeoutMs ?? TIMEOUT_MS)
  let url = validatePreviewUrl(value)
  const visited = new Set()
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (visited.has(url.href)) throw new PreviewError('This product link redirects in a loop.')
    visited.add(url.href)
    // Each redirect leads to a fresh address check before opening a connection.
    const address = await resolvePublicAddress(url, options.resolve || dnsLookup, deadline)
    const page = await requestPage(url, address, {
      deadline,
      maxBytes: options.maxBytes ?? MAX_BYTES,
      request: options.request,
      image: options.image,
    })
    if (page.html) return { html: page.html, charset: page.charset, url: url.href }
    if (!page.location) throw new PreviewError('This product link has an invalid redirect.')
    if (redirects === MAX_REDIRECTS) throw new PreviewError('This product link has too many redirects.')
    try {
      url = validatePreviewUrl(new URL(page.location, url).href)
    } catch (error) {
      if (error instanceof PreviewError) throw error
      throw new PreviewError('This product link has an invalid redirect.')
    }
  }
}

export function extractAmazonAsin(value) {
  let url
  try {
    url = validatePreviewUrl(value)
  } catch {
    return null
  }
  if (!AMAZON_CURRENCIES.has(amazonDomain(url))) return null
  return /\/(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?:\/|$)/i.exec(url.pathname)?.[1].toUpperCase() || null
}

function amazonDomain(url) {
  return url.hostname.replace(/\.$/, '').replace(/^(www|smile|m)\./, '')
}

function kohlsProduct(url) {
  // Use the catalog image fallback only when the Kohl's URL contains a product ID.
  if (!['kohls.com', 'www.kohls.com'].includes(url.hostname)) return null
  return /^\/product\/prd-(\d{5,10})(?:\/([a-z0-9-]+)\.jsp)?\/?$/i.exec(url.pathname)
}

export async function fetchAmazonThumbnail(value, options = {}) {
  const asin = extractAmazonAsin(value)
  if (!asin) throw new PreviewError('A product thumbnail is unavailable.')
  // Amazon exposes some catalog images publicly by ASIN. Fetch and inspect the
  // actual response: unavailable products often return a 1px placeholder.
  return fetchVerifiedThumbnail(`https://images-na.ssl-images-amazon.com/images/P/${asin}.01.LZZZZZZZ.jpg`, options)
}

export async function fetchKohlsThumbnail(value, options = {}) {
  const product = kohlsProduct(validatePreviewUrl(value))
  if (!product) throw new PreviewError('A product thumbnail is unavailable.')
  return fetchVerifiedThumbnail(`https://media.kohlsimg.com/is/image/kohls/${product[1]}?hei=800&op_sharpen=1&wid=800`, options)
}

async function fetchVerifiedThumbnail(imageUrl, options) {
  const page = await fetchPreviewHtml(imageUrl, { ...options, image: true, maxBytes: options.maxBytes ?? 2 * 1024 * 1024 })
  let dimensions
  try {
    dimensions = imageSize(page.html)
  } catch {
    throw new PreviewError('A product thumbnail is unavailable.')
  }
  if (!['jpg', 'png', 'webp', 'gif'].includes(dimensions.type) ||
    dimensions.width < 32 || dimensions.height < 32 || dimensions.width > 10000 || dimensions.height > 10000) {
    throw new PreviewError('A product thumbnail is unavailable.')
  }
  return page.url
}

function text(value, maxLength = 600) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  // eslint-disable-next-line no-control-regex -- Remove controls from untrusted metadata.
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength) || null
}

function safeImageUrl(value, pageUrl) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) return null
  try {
    // Retailers sometimes give us a relative image path such as /images/product.jpg.
    const image = validatePreviewUrl(new URL(value, pageUrl).href)
    if (/\/(?:1x1|spacer|transparent(?:[-_]pixel)?)\.(?:gif|png|jpe?g|webp)$/i.test(image.pathname)) return null
    return image.href
  } catch {
    return null
  }
}

function amazonImages($) {
  const image = $('#landingImage, #imgTagWrapperId img, #ebooksImgBlkFront').first()
  let dynamic = []
  try {
    dynamic = Object.keys(JSON.parse(image.attr('data-a-dynamic-image') || '{}'))
  } catch {
    // Amazon's optional dynamic-image map may be absent or invalid.
  }
  return [image.attr('data-old-hires'), ...dynamic, image.attr('data-src'), image.attr('src')]
}

function amazonPrice($, currency) {
  // The buy box can contain a crossed-out list price as well as today's price.
  const currentPriceBlocks = [
    '#corePriceDisplay_desktop_feature_div .priceToPay',
    '#corePrice_feature_div .a-price:not(.a-text-price)',
    '#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price)',
    '#corePrice_desktop .a-price:not(.a-text-price)',
    '#apex_desktop .priceToPay',
    '#corePriceDisplay_mobile_feature_div .priceToPay',
  ]
  for (const selector of currentPriceBlocks) {
    const block = $(selector).first()
    const accessible = parsePrice(block.find('.a-offscreen').first().text(), null, currency)
    if (accessible) return accessible
    // Some layouts put the whole price and the cents in separate spans.
    const whole = block.find('.a-price-whole').first().clone()
    const separator = whole.find('.a-price-decimal').first().text().trim() || '.'
    whole.find('.a-price-decimal').remove()
    const digits = whole.text().trim()
    if (!digits) continue
    const fraction = block.find('.a-price-fraction').first().text().trim()
    const amount = fraction ? `${digits}${separator}${fraction}` : digits
    const price = parsePrice(amount, null, currency)
    if (price) return price
  }
  const selectors = [
    '#priceblock_dealprice', '#priceblock_ourprice', '#price_inside_buybox',
  ]
  return selectors.map((selector) => parsePrice($(selector).first().text(), null, currency)).find(Boolean)
}

function slickdealsPrice($, url) {
  if (!['slickdeals.net', 'www.slickdeals.net'].includes(url.hostname)) return null
  const threadId = /^\/f\/(\d+)(?:-|\/|$)/.exec(url.pathname)?.[1]
  if (!threadId) return null
  // An embedded product can belong to another thread. Match it to the requested thread ID.
  let exact
  $('script:not([src])').each((_, element) => {
    const source = $(element).text().trimStart()
    const payload = /^var dataLayer\s*=\s*(\{.*?\});\s*var gtmDl/s.exec(source)?.[1]
    if (!payload) return
    try {
      const product = JSON.parse(payload).product
      if (String(product?.threadId) === threadId) exact = parsePrice(product.finalPrice, 'USD')
    } catch {
      // The visible final-price label is still available if this data is missing.
    }
    if (exact) return false
  })
  return exact || parsePrice($('[data-qa="ddp-final-price"]').first().text(), 'USD')
}

function itemValue(element) {
  return element.attr('content') || element.attr('value') || element.text()
}

function microdataPrice($, localCurrency) {
  const prices = $('[itemprop~="price"]').filter((_, element) => !$(element).closest('del, s, strike').length).slice(0, 10)
  const currencies = $('[itemprop~="priceCurrency"]')
  const found = prices.toArray().map((element) => {
    const price = $(element)
    // The currency inside the same item is the best match for this price.
    const scopeCurrency = price.closest('[itemscope]').find('[itemprop~="priceCurrency"]').first()
    const currency = scopeCurrency.length ? scopeCurrency : currencies.length === 1 ? currencies : $([])
    return parsePrice(itemValue(price), itemValue(currency), localCurrency)
  }).filter(Boolean)
  const first = found[0]
  return first && found.every(({ price, currency }) => price === first.price && currency === first.currency) ? first : null
}

export function parseProductMetadata(html, pageUrl, charset) {
  // Use the response charset when it is available, even if the page forgot its own charset tag.
  const $ = Buffer.isBuffer(html) ? loadBuffer(html, { encoding: { transportLayerEncodingLabel: charset } }) : load(html)
  // A retailer can return a challenge page with status 200. Keep "Robot Check" out of the deal title.
  if ($('form[action*="validateCaptcha"], #captchacharacters, #challenge-running, #cf-challenge-running').length ||
    /^(robot check|just a moment|access denied|attention required)/i.test($('title').text().trim())) {
    throw new PreviewError('This website did not allow a product preview.')
  }
  const metadata = new Map()
  $('meta').each((_, element) => {
    const key = ($(element).attr('property') || $(element).attr('name') || '').toLowerCase()
    if (!metadata.has(key)) metadata.set(key, $(element).attr('content'))
  })
  const url = new URL(pageUrl)
  const structured = readStructuredData($, pageUrl)
  const { product } = structured
  const amazonCurrency = extractAmazonAsin(pageUrl) ? AMAZON_CURRENCIES.get(amazonDomain(url)) : null
  const storeCurrency = amazonCurrency || (kohlsProduct(url) ? 'USD' : null)
  const itemImages = $('[itemprop~="image"]').slice(0, 20).toArray().flatMap((element) => {
    const item = $(element)
    return ['content', 'href', 'data-src', 'src'].map((attribute) => item.attr(attribute))
  })
  const image = [
    ...(amazonCurrency ? amazonImages($) : []), ...structuredImages(product?.image, structured.resolve), ...itemImages,
    metadata.get('og:image:secure_url'), metadata.get('og:image'), metadata.get('og:image:url'),
    metadata.get('twitter:image'), metadata.get('twitter:image:src'), $('link[rel="image_src"]').first().attr('href'),
  ]
    .map((value) => safeImageUrl(value, pageUrl)).find(Boolean) || null
  const title = text((amazonCurrency && $('#productTitle').text()) || product?.name || metadata.get('og:title') ||
    metadata.get('twitter:title') || $('title').text(), 300)
  const description = text(product?.description || metadata.get('og:description') || metadata.get('description') || metadata.get('twitter:description'))
  const metaPrice = (prefix, fallbackCurrency) =>
    parsePrice(metadata.get(`${prefix}:amount`), metadata.get(`${prefix}:currency`) || fallbackCurrency, storeCurrency)
  // Try storefront-specific prices first, then work through the more general markup.
  const amount = slickdealsPrice($, url) || (amazonCurrency && amazonPrice($, amazonCurrency)) ||
    metaPrice('product:sale_price', metadata.get('product:price:currency')) || structuredPrice(structured, storeCurrency) ||
    metaPrice('product:price') || metaPrice('og:price') || microdataPrice($, storeCurrency)
  return { image, title, description, price: amount?.price || null, currency: amount?.currency || null, url: pageUrl }
}

export function createPreviewService(options = {}) {
  // Reuse finished previews and share a single request when the same link is already loading.
  const cache = new Map()
  const inFlight = new Map()
  const cacheLimit = options.cacheLimit ?? 100
  const cacheTtlMs = options.cacheTtlMs ?? 10 * 60 * 1000
  const partialCacheTtlMs = options.partialCacheTtlMs ?? Math.min(cacheTtlMs, 60000)
  const loadHtml = options.fetchHtml || fetchPreviewHtml
  const loadAmazonThumbnail = options.fetchAmazonThumbnail || fetchAmazonThumbnail
  const loadKohlsThumbnail = options.fetchKohlsThumbnail || fetchKohlsThumbnail
  return async (value) => {
    const original = validatePreviewUrl(value)
    const url = original.href
    const cached = cache.get(url)
    if (cached && cached.expires > Date.now()) return cached.result
    cache.delete(url)
    if (inFlight.has(url)) return inFlight.get(url)
    if (inFlight.size >= 8) throw new PreviewError('Product previews are busy. Try again shortly.', 429)
    const pending = (async () => {
      const deadline = Date.now() + (options.timeoutMs ?? TIMEOUT_MS)
      const amazonAsin = extractAmazonAsin(url)
      const kohls = kohlsProduct(original)
      const loadThumbnail = amazonAsin ? loadAmazonThumbnail : kohls ? loadKohlsThumbnail : null
      // Keep the original product variant options while dropping marketing and search parameters.
      const productUrl = amazonAsin ? new URL(`/dp/${amazonAsin}`, original) : original
      if (amazonAsin) {
        for (const parameter of ['th', 'psc']) {
          if (original.searchParams.has(parameter)) productUrl.searchParams.set(parameter, original.searchParams.get(parameter))
        }
      }
      let result
      let originalError
      try {
        // Leave part of the time budget for the catalog image if the page has no usable thumbnail.
        const page = await loadHtml(productUrl.href, { deadline: loadThumbnail ? Math.min(deadline, Date.now() + 5000) : deadline })
        result = parseProductMetadata(page.html, page.url, page.charset)
        if (!result.image && !result.title && result.price === null) throw new PreviewError('No product preview was available for this link.')
      } catch (error) {
        // Keep validation failures intact, including failures on redirects.
        if (!loadThumbnail || (error instanceof PreviewError && error.status === 400)) throw error
        originalError = error
      }
      if (loadThumbnail && !result?.image) {
        try {
          const image = await loadThumbnail(url, { deadline })
          const slug = kohls?.[2]?.replace(/-+/g, ' ')
          // A catalog image can stand on its own. Leave the price empty if we could not read it.
          result = { title: text(slug && slug[0].toUpperCase() + slug.slice(1), 300), description: null,
            price: null, currency: null, ...result, image, url }
        } catch {
          if (originalError) throw originalError
        }
      }
      if (!result) throw originalError || new PreviewError('No product preview was available for this link.')
      // A partial preview can get another chance sooner, for example after a brief retailer outage.
      const ttl = result.title && result.price !== null && result.image ? cacheTtlMs : partialCacheTtlMs
      cache.set(url, { result, expires: Date.now() + ttl })
      while (cache.size > cacheLimit) cache.delete(cache.keys().next().value)
      return result
    })()
    inFlight.set(url, pending)
    try {
      return await pending
    } finally {
      inFlight.delete(url)
    }
  }
}

export function createDealPreviewMiddleware(options = {}) {
  const preview = options.preview || createPreviewService()
  return async (request, response, next) => {
    let url
    try {
      url = new URL(request.url, 'http://localhost')
    } catch {
      next()
      return
    }
    if (url.pathname !== '/api/deal-preview') {
      next()
      return
    }
    // The service controls preview freshness. Keep the browser from caching a response separately.
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.method !== 'GET') {
      response.statusCode = 405
      response.setHeader('Allow', 'GET')
      response.end(JSON.stringify({ error: 'Use GET to load a product preview.' }))
      return
    }
    try {
      const result = await preview(url.searchParams.get('url'))
      response.statusCode = 200
      response.end(JSON.stringify(result))
    } catch (error) {
      response.statusCode = error instanceof PreviewError ? error.status : 422
      response.end(JSON.stringify({ error: error instanceof PreviewError ? error.message : 'A product preview is unavailable for this link.' }))
    }
  }
}

