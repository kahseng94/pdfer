/** Build a static, printable document in an inert HTML document. Only the clean tree is mounted. */
export const MAX_HTML_BYTES = 5 * 1024 * 1024
const elements = new Set(('article section main header footer nav aside div span h1 h2 h3 h4 h5 h6 p br hr ' +
  'strong b i em u s del ins sup sub small mark q cite abbr time code pre kbd blockquote address ' +
  'ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td figure figcaption img a').split(' '))
const discard = new Set('script style link meta base title iframe object embed template noscript svg math audio video canvas input textarea button select'.split(' '))
const attributes = ['id', 'class', 'dir', 'lang', 'title', 'colspan', 'rowspan', 'scope', 'start', 'reversed', 'width', 'height', 'hidden']
const properties = new Set(('color background-color font font-family font-size font-style font-weight line-height text-align text-decoration ' +
  'text-indent text-transform white-space overflow-wrap word-break letter-spacing vertical-align display ' +
  'width height min-width max-width min-height max-height margin padding border border-color border-style border-width ' +
  'border-collapse border-spacing border-radius box-sizing float clear list-style-type table-layout ' +
  'break-before break-after break-inside page-break-before page-break-after page-break-inside orphans widows ' +
  'flex flex-direction flex-wrap justify-content align-items gap grid-template-columns').split(' '))
for (const edge of ['top', 'right', 'bottom', 'left']) {
  for (const property of ['margin', 'padding', 'border']) properties.add(property + '-' + edge)
  for (const aspect of ['color', 'style', 'width']) properties.add('border-' + edge + '-' + aspect)
}
const pageProperties = new Set(['size', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left'])

function cleanStyle(input: CSSStyleDeclaration | CSSPageDescriptors, allowed = properties) {
  const declarations: string[] = []
  for (let i = 0; i < input.length; i++) {
    const key = input.item(i)
    const value = input.getPropertyValue(key)
    if (allowed.has(key) && !/[\\@{}]|(?:url|var|image-set|attr)\s*\(/i.test(value)) {
      const important = input.getPropertyPriority(key) ? ' !important' : ''
      declarations.push(key + ': ' + value + important + ';')
    }
  }
  return declarations.join(' ')
}

function sheetRules(rules: CSSRuleList, pageRules: string[]): string {
  const result = []
  for (const rule of Array.from(rules)) {
    if (rule.type === CSSRule.STYLE_RULE) {
      const style = rule as CSSStyleRule
      if (!/:(?:host|host-context)|::(?:part|slotted)/i.test(style.selectorText)) {
        result.push(style.selectorText.replaceAll(':root', 'html') + '{' + cleanStyle(style.style) + '}')
      }
    } else if (rule.type === CSSRule.MEDIA_RULE) {
      const media = rule as CSSMediaRule
      const nestedPages: string[] = []
      result.push('@media ' + media.conditionText + '{' + sheetRules(media.cssRules, nestedPages) + '}')
      if (nestedPages.length) pageRules.push('@media ' + media.conditionText + '{' + nestedPages.join('\n') + '}')
    } else if (rule.type === CSSRule.PAGE_RULE) {
      const page = rule as CSSPageRule
      if (/^[\w-]*(?::(?:first|left|right|blank))?$/.test(page.selectorText)) {
        pageRules.push('@page ' + page.selectorText + '{' + cleanStyle(page.style, pageProperties) + '}')
      }
    }
  }
  return result.join('\n')
}

function copyAttributes(source: Element, target: HTMLElement) {
  for (const name of attributes) if (source.hasAttribute(name)) target.setAttribute(name, source.getAttribute(name)!)
  if (source.hasAttribute('style')) target.style.cssText = cleanStyle((source as HTMLElement).style)
}

function cleanNode(source: Node): Node | null {
  if (source.nodeType === Node.TEXT_NODE) return document.createTextNode(source.textContent ?? '')
  if (source.nodeType !== Node.ELEMENT_NODE) return null
  const element = source as HTMLElement
  const tag = element.localName
  if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || discard.has(tag)) return null
  const target = elements.has(tag) ? document.createElement(tag) : document.createDocumentFragment()
  if (target instanceof HTMLElement) {
    copyAttributes(element, target)
    if (tag === 'img') {
      const src = element.getAttribute('src') ?? ''
      const alt = element.getAttribute('alt') ?? ''
      if (!/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z\d+/=\s]+$/i.test(src)) return document.createTextNode(alt)
      target.setAttribute('alt', alt)
      target.setAttribute('src', src)
    } else if (tag === 'a') {
      const href = element.getAttribute('href')?.trim() ?? ''
      if (/^(?:https?:\/\/|mailto:|#)/i.test(href)) target.setAttribute('href', href)
    }
  }
  for (const child of Array.from(element.childNodes)) {
    const clean = cleanNode(child)
    if (clean) target.appendChild(clean)
  }
  return target
}

export function prepareHtml(source: string, name: string) {
  // A template's owner document has no browsing context. Keep the parsing root
  // disconnected so even frames and resource links are inert before filtering.
  const input = document.createElement('template').content.ownerDocument.createElement('html')
  input.innerHTML = source
  const styles = ['html{color:#18181b;background:white;font:12pt/1.5 sans-serif}body{margin:0}img{max-width:100%}table{border-collapse:collapse}th,td{padding:.25em}pre{white-space:pre-wrap}']
  const pageStyles = ['@page { margin: 15mm }']
  for (const tag of Array.from(input.querySelectorAll('style'))) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(tag.textContent ?? '')
    const pages: string[] = []
    const css = sheetRules(sheet.cssRules, pages)
    const media = tag.media.trim()
    if (!media) styles.push(css)
    else if (/^(print|screen|all)$/i.test(media)) styles.push('@media ' + media + '{' + css + '}')
    if (!media || /^(print|all)$/i.test(media)) pageStyles.push(...pages)
  }
  const content = document.createElement('html')
  copyAttributes(input, content)
  const body = document.createElement('body')
  const sourceBody = input.querySelector('body') ?? input
  copyAttributes(sourceBody, body)
  for (const child of Array.from(sourceBody.childNodes)) {
    const clean = cleanNode(child)
    if (clean) body.append(clean)
  }
  if (!body.textContent?.trim() && !body.querySelector('img,hr,table')) throw new Error('This HTML contains no printable content.')
  content.append(body)
  return { content, css: styles.join('\n'), pageCss: pageStyles.join('\n'), title: input.querySelector('title')?.textContent?.trim() || name.replace(/\.html?$/i, '') || 'Document' }
}

export function displayHtml(host: HTMLElement, prepared: ReturnType<typeof prepareHtml>) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = prepared.css
  root.replaceChildren(style, prepared.content.cloneNode(true))
  return root
}
