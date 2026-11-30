import {
  isElementNode,
  getParentNode,
  isTextNode
} from '@cloudcare/browser-core'

import {
  NodePrivacyLevel,
  PRIVACY_ATTR_NAME,
  FORM_PRIVATE_TAG_NAMES,
  CENSORED_STRING_MARK
} from '../constants'

export var MAX_ATTRIBUTE_VALUE_CHAR_LENGTH = 100_000

var TEXT_MASKING_CHAR = 'x'
export var MAX_PRIVACY_ANCESTOR_DEPTH = 1000

/**
 * Get node privacy level by iterating over its ancestors. When the direct parent privacy level is
 * know, it is best to use something like:
 *
 * derivePrivacyLevelGivenParent(getNodeSelfPrivacyLevel(node), parentNodePrivacyLevel)
 */
export function getNodePrivacyLevel(node, defaultPrivacyLevel, cache, selector) {
  if (cache && cache.has(node)) {
    return cache.get(node)
  }

  // Resolve ancestors iteratively so an adversarially deep DOM cannot grow the
  // JavaScript stack. If the watermark is crossed, fail closed: hiding the
  // branch is safer than spending unbounded time resolving its privacy chain.
  var unresolvedNodes = []
  var inheritedPrivacyLevel
  var depth = 0
  var match
  for (var currentNode = node; currentNode; currentNode = getParentNode(currentNode)) {
    if (cache && cache.has(currentNode)) {
      inheritedPrivacyLevel = cache.get(currentNode)
      break
    }
    if (depth++ >= MAX_PRIVACY_ANCESTOR_DEPTH) {
      inheritedPrivacyLevel = NodePrivacyLevel.HIDDEN
      break
    }
    // Canvas draws only need the elements that can change privacy. Keep counting
    // skipped ancestors and restart native matching when crossing a shadow root.
    if (selector && typeof currentNode.closest === 'function') {
      if (match === undefined) match = currentNode.closest(selector)
      if (currentNode !== match) continue
    }
    unresolvedNodes.push(currentNode)
    match = undefined
  }
  if (inheritedPrivacyLevel === undefined) {
    inheritedPrivacyLevel = defaultPrivacyLevel
  }

  while (unresolvedNodes.length) {
    var unresolvedNode = unresolvedNodes.pop()
    inheritedPrivacyLevel = reducePrivacyLevel(
      getNodeSelfPrivacyLevel(unresolvedNode),
      inheritedPrivacyLevel
    )
    if (cache) {
      cache.set(unresolvedNode, inheritedPrivacyLevel)
    }
  }
  return inheritedPrivacyLevel
}

/**
 * Reduces the next privacy level based on self + parent privacy levels
 */
export function reducePrivacyLevel(childPrivacyLevel, parentNodePrivacyLevel) {
  switch (parentNodePrivacyLevel) {
    // These values cannot be overridden
    case NodePrivacyLevel.HIDDEN:
    case NodePrivacyLevel.IGNORE:
      return parentNodePrivacyLevel
  }
  switch (childPrivacyLevel) {
    case NodePrivacyLevel.ALLOW:
    case NodePrivacyLevel.MASK:
    case NodePrivacyLevel.MASK_USER_INPUT:
    case NodePrivacyLevel.HIDDEN:
    case NodePrivacyLevel.IGNORE:
      return childPrivacyLevel
    default:
      return parentNodePrivacyLevel
  }
}

// Explicit privacy attributes and their class aliases use the same level names.
var overridablePrivacyLevels = [NodePrivacyLevel.MASK, NodePrivacyLevel.MASK_USER_INPUT, NodePrivacyLevel.ALLOW]

/**
 * Determines the node's own privacy level without checking for ancestors.
 */
export function getNodeSelfPrivacyLevel(node) {
  // Only Element types can have a privacy level set
  if (!isElementNode(node)) {
    return
  }

  var privAttr = node.getAttribute(PRIVACY_ATTR_NAME)

  function matchesPrivacyLevel(level) {
    return privAttr === level || node.classList.contains('gc-privacy-' + level)
  }

  // Overrules for replay purpose
  if (node.tagName === 'BASE') {
    return NodePrivacyLevel.ALLOW
  }

  if (matchesPrivacyLevel(NodePrivacyLevel.HIDDEN)) {
    return NodePrivacyLevel.HIDDEN
  }

  // Overrules to enforce end-user protection
  if (node.localName === 'input') {
    if (/^(password|email|tel|hidden)$/.test(node.type)) {
      return NodePrivacyLevel.MASK
    }
    var autocomplete = node.getAttribute('autocomplete')
    // Handle input[autocomplete=cc-number/cc-csc/cc-exp/cc-exp-month/cc-exp-year]
    if (autocomplete && /(?:^|[\t\n\f\r ])cc-/i.test(autocomplete)) {
      return NodePrivacyLevel.MASK
    }
  }

  for (var i = 0; i < overridablePrivacyLevels.length; i++) {
    var level = overridablePrivacyLevels[i]
    if (matchesPrivacyLevel(level)) return level
  }

  if (shouldIgnoreElement(node)) {
    return NodePrivacyLevel.IGNORE
  }
}

/**
 * Helper aiming to unify `mask` and `mask-user-input` privacy levels:
 *
 * In the `mask` case, it is trivial: we should mask the element.
 *
 * In the `mask-user-input` case, we should mask the element only if it is a "form" element or the
 * text belongs to an editable region).
 *
 * Other `shouldMaskNode` cases are edge cases that should not matter too much (ex: should we mask a
 * node if it is ignored or hidden? it doesn't matter since it won't be serialized).
 */
export function shouldMaskNode(configuration, node, privacyLevel) {
  if (
    configuration.shouldMaskNode &&
    configuration.shouldMaskNode(node, privacyLevel) === true
  )
    return true
  switch (privacyLevel) {
    case NodePrivacyLevel.MASK:
    case NodePrivacyLevel.HIDDEN:
    case NodePrivacyLevel.IGNORE:
      return true
    case NodePrivacyLevel.MASK_USER_INPUT: {
      var element = isTextNode(node) ? node.parentElement : node
      return !!(element && (element.isContentEditable || isFormElement(element)))
    }
    default:
      return false
  }
}

export function getElementTagName(node) {
  // Named form controls can shadow the form's tagName property.
  return typeof node.tagName === 'string' ? node.tagName : 'FORM'
}

function isFormElement(node) {
  var tagName = getElementTagName(node).toUpperCase()
  if (tagName === 'INPUT') {
    return !/^(button|color|reset|submit)$/.test(node.type)
  }
  return !!FORM_PRIVATE_TAG_NAMES[tagName]
}

/**
 * Text censoring non-destructively maintains whitespace characters in order to preserve text shape
 * during replay.
 */
export var censorText = function (text) {
  return text.replace(/\S/g, TEXT_MASKING_CHAR)
}

export function getTextContent(
  configuration,
  textNode,
  ignoreWhiteSpace,
  parentNodePrivacyLevel
) {
  var parent = textNode.parentElement
  var tagName = parent && parent.localName
  var text = textNode.textContent || ''
  if (ignoreWhiteSpace && !text.trim()) return
  if (tagName === 'script' || parentNodePrivacyLevel === NodePrivacyLevel.HIDDEN) {
    return CENSORED_STRING_MARK
  }
  // Option and textarea text can itself be the control's value.
  var control = parent && closestTextControl(parent)
  if (control) {
    var controlPrivacyLevel = control === parent
      ? parentNodePrivacyLevel
      : getNodePrivacyLevel(control, configuration.defaultPrivacyLevel || parentNodePrivacyLevel)
    if (shouldMaskNode(configuration, control, controlPrivacyLevel)) {
      return control.localName === 'option' ? CENSORED_STRING_MARK : censorText(text)
    }
  }
  if (!shouldMaskNode(configuration, textNode, parentNodePrivacyLevel)) {
    return text
  }
  switch (tagName) {
    case 'datalist':
    case 'select':
    case 'optgroup':
      return text.trim() ? text : undefined
    case 'option':
      return CENSORED_STRING_MARK
    default:
      return censorText(text)
  }
}

function closestTextControl(element) {
  if (Element.prototype.closest) {
    return Element.prototype.closest.call(element, 'option,textarea')
  }
  while (element && element.localName !== 'option' && element.localName !== 'textarea') {
    element = element.parentElement
  }
  return element
}

var ignoredMetaNames = [
  'msapplication-tileimage', 'msapplication-tilecolor', 'application-name',
  'keywords', 'description', 'pinterest', 'robots', 'googlebot', 'bingbot',
  'author', 'generator', 'framework', 'publisher', 'progid',
  'google-site-verification', 'yandex-verification', 'csrf-token',
  'p:domain_verify', 'verify-v1', 'verification', 'shopify-checkout-api-token'
]

/**
 * We don't need this logic on the recorder side.
 * For security related meta's, customer can mask themmanually given they
 * are easy to identify in the HEAD tag.
 */
export function shouldIgnoreElement(element) {
  if (element.nodeName === 'SCRIPT') {
    return true
  }

  if (element.nodeName === 'LINK') {
    var relAttribute = getLowerCaseAttribute('rel')
    return (
      // Link as script - Ignore only when rel=preload, modulepreload or prefetch
      (/preload|prefetch/i.test(relAttribute) &&
        getLowerCaseAttribute('as') === 'script') ||
      // Favicons
      relAttribute === 'shortcut icon' ||
      relAttribute === 'icon'
    )
  }

  if (element.nodeName === 'META') {
    var nameAttribute = getLowerCaseAttribute('name')
    var relAttribute = getLowerCaseAttribute('rel')
    return (
      ignoredMetaNames.indexOf(nameAttribute) !== -1 ||
      /^(og|twitter):/.test(nameAttribute) ||
      /^(og|twitter|fb|article|product):/.test(getLowerCaseAttribute('property')) ||
      relAttribute === 'icon' ||
      relAttribute === 'apple-touch-icon' ||
      relAttribute === 'shortcut icon' ||
      element.hasAttribute('http-equiv')
    )
  }

  function getLowerCaseAttribute(name) {
    return (element.getAttribute(name) || '').toLowerCase()
  }

  return false
}
