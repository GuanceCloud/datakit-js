import {
  CENSORED_STRING_MARK,
  NodePrivacyLevel,
  PRIVACY_ATTR_NAME,
  PRIVACY_ATTR_VALUE_ALLOW,
  PRIVACY_ATTR_VALUE_HIDDEN,
  PRIVACY_ATTR_VALUE_MASK,
  PRIVACY_ATTR_VALUE_MASK_USER_INPUT
} from '../../../constants'
import {
  censorText,
  getNodePrivacyLevel,
  getNodeSelfPrivacyLevel,
  getTextContent,
  MAX_PRIVACY_ANCESTOR_DEPTH,
  reducePrivacyLevel,
  shouldMaskNode
} from './privacy'

describe('replay/record/privacy', () => {
  it('should ignore known metadata and preserve unrelated names and properties', () => {
    const meta = document.createElement('meta')
    function level(attribute, value) {
      meta.setAttribute(attribute, value)
      const privacy = getNodeSelfPrivacyLevel(meta)
      meta.removeAttribute(attribute)
      return privacy
    }
    expect(level('name', 'Google-Site-Verification')).toBe(NodePrivacyLevel.IGNORE)
    expect(level('name', 'csrf-token-extra')).toBeUndefined()
    expect(level('property', 'article:author')).toBe(NodePrivacyLevel.IGNORE)
    expect(level('name', 'article:author')).toBeUndefined()
    expect(level('property', 'fb:app_id')).toBe(NodePrivacyLevel.IGNORE)
    expect(level('property', 'my-og:title')).toBeUndefined()
  })

  it('should resolve self privacy level from input types, attributes, and classes', () => {
    const passwordInput = document.createElement('input')
    passwordInput.type = 'password'
    expect(getNodeSelfPrivacyLevel(passwordInput)).toBe(NodePrivacyLevel.MASK)

    const hiddenDiv = document.createElement('div')
    hiddenDiv.setAttribute(PRIVACY_ATTR_NAME, PRIVACY_ATTR_VALUE_HIDDEN)
    expect(getNodeSelfPrivacyLevel(hiddenDiv)).toBe(NodePrivacyLevel.HIDDEN)

    const allowDiv = document.createElement('div')
    allowDiv.setAttribute(PRIVACY_ATTR_NAME, PRIVACY_ATTR_VALUE_ALLOW)
    expect(getNodeSelfPrivacyLevel(allowDiv)).toBe(NodePrivacyLevel.ALLOW)

    const maskUserInputDiv = document.createElement('div')
    maskUserInputDiv.setAttribute(
      PRIVACY_ATTR_NAME,
      PRIVACY_ATTR_VALUE_MASK_USER_INPUT
    )
    expect(getNodeSelfPrivacyLevel(maskUserInputDiv)).toBe(
      NodePrivacyLevel.MASK_USER_INPUT
    )

    const maskDiv = document.createElement('div')
    maskDiv.setAttribute(PRIVACY_ATTR_NAME, PRIVACY_ATTR_VALUE_MASK)
    expect(getNodeSelfPrivacyLevel(maskDiv)).toBe(NodePrivacyLevel.MASK)
  })

  it('should compute inherited privacy levels and cache them', () => {
    const cache = new WeakMap()
    const grandParent = document.createElement('section')
    const parent = document.createElement('div')
    parent.setAttribute(PRIVACY_ATTR_NAME, PRIVACY_ATTR_VALUE_MASK)
    const child = document.createElement('span')
    grandParent.appendChild(parent)
    parent.appendChild(child)

    expect(getNodePrivacyLevel(child, NodePrivacyLevel.ALLOW, cache)).toBe(
      NodePrivacyLevel.MASK
    )
    expect(cache.get(grandParent)).toBe(NodePrivacyLevel.ALLOW)
    expect(cache.get(parent)).toBe(NodePrivacyLevel.MASK)
    expect(cache.get(child)).toBe(NodePrivacyLevel.MASK)
  })

  it('should fail closed without recursive stack growth on excessive ancestor depth', () => {
    const root = document.createElement('div')
    let current = root
    for (let depth = 0; depth <= MAX_PRIVACY_ANCESTOR_DEPTH; depth += 1) {
      const child = document.createElement('div')
      current.appendChild(child)
      current = child
    }

    expect(() =>
      getNodePrivacyLevel(current, NodePrivacyLevel.ALLOW)
    ).not.toThrow()
    expect(
      getNodePrivacyLevel(current, NodePrivacyLevel.ALLOW)
    ).toBe(NodePrivacyLevel.HIDDEN)
  })

  it('should reduce privacy levels with hidden/ignore precedence', () => {
    expect(
      reducePrivacyLevel(NodePrivacyLevel.ALLOW, NodePrivacyLevel.HIDDEN)
    ).toBe(NodePrivacyLevel.HIDDEN)
    expect(
      reducePrivacyLevel(NodePrivacyLevel.MASK, NodePrivacyLevel.ALLOW)
    ).toBe(NodePrivacyLevel.MASK)
    expect(
      reducePrivacyLevel(undefined, NodePrivacyLevel.MASK_USER_INPUT)
    ).toBe(NodePrivacyLevel.MASK_USER_INPUT)
  })

  it('should decide whether nodes should be masked', () => {
    const input = document.createElement('input')
    input.type = 'text'
    const textNode = document.createTextNode('secret')
    input.appendChild(textNode)

    expect(shouldMaskNode({}, input, NodePrivacyLevel.MASK)).toBeTrue()
    expect(
      shouldMaskNode({}, textNode, NodePrivacyLevel.MASK_USER_INPUT)
    ).toBeTrue()
    expect(
      shouldMaskNode(
        {
          shouldMaskNode: () => true
        },
        input,
        NodePrivacyLevel.ALLOW
      )
    ).toBeTrue()
  })

  it('should censor and normalize text content according to privacy rules', () => {
    expect(censorText('ab c')).toBe('xx x')

    const option = document.createElement('option')
    const optionText = document.createTextNode('visible')
    option.appendChild(optionText)
    expect(
      getTextContent({}, optionText, false, NodePrivacyLevel.MASK)
    ).toBe(CENSORED_STRING_MARK)

    const script = document.createElement('script')
    const scriptText = document.createTextNode('alert(1)')
    script.appendChild(scriptText)
    expect(
      getTextContent({}, scriptText, false, NodePrivacyLevel.ALLOW)
    ).toBe(CENSORED_STRING_MARK)

    const span = document.createElement('span')
    const whiteSpaceText = document.createTextNode('   ')
    span.appendChild(whiteSpaceText)
    expect(getTextContent({}, whiteSpaceText, true, NodePrivacyLevel.ALLOW)).toBeUndefined()
  })
  it('masks inherited editable text and respects noneditable islands', () => {
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    editor.innerHTML = '<span>draft</span><span contenteditable="false">label</span>'
    document.body.appendChild(editor)
    try {
      const level = NodePrivacyLevel.MASK_USER_INPUT
      expect(getTextContent({}, editor.firstChild.firstChild, false, level)).toBe('xxxxx')
      expect(getTextContent({}, editor.lastChild.firstChild, false, level)).toBe('label')
      expect(getTextContent({}, editor.firstChild.firstChild, false, NodePrivacyLevel.ALLOW)).toBe('draft')
    } finally {
      editor.remove()
    }
  })

  it('recognizes payment autocomplete tokens and keeps explicit hidden strongest', () => {
    const input = document.createElement('input')
    for (const token of ['billing cc-number', 'section-checkout CC-CSC', 'cc-exp']) {
      input.setAttribute('autocomplete', token)
      expect(getNodePrivacyLevel(input, NodePrivacyLevel.ALLOW)).toBe(NodePrivacyLevel.MASK)
    }
    input.classList.add('gc-privacy-hidden')
    expect(getNodeSelfPrivacyLevel(input)).toBe(NodePrivacyLevel.HIDDEN)
    input.removeAttribute('autocomplete')
    for (const type of ['email', 'tel', 'password', 'hidden']) {
      input.type = type
      expect(getNodeSelfPrivacyLevel(input)).toBe(NodePrivacyLevel.HIDDEN)
    }
  })

  it('masks text supplying the value of a privately marked option or textarea', () => {
    for (const tag of ['option', 'textarea']) {
      const element = document.createElement(tag)
      element.textContent = 'private'
      const text = getTextContent({ shouldMaskNode: node => node === element },
        element.firstChild, false, NodePrivacyLevel.ALLOW)
      expect(text).toBe(tag === 'option' ? CENSORED_STRING_MARK : 'xxxxxxx')
    }
  })

  it('applies the owning option privacy to nested text, including after a move', () => {
    const option = document.createElement('option')
    const span = option.appendChild(document.createElement('span'))
    const text = span.appendChild(document.createTextNode('Blue'))
    const level = NodePrivacyLevel.MASK_USER_INPUT
    expect(getTextContent({}, text, false, level)).toBe(CENSORED_STRING_MARK)
    expect(getTextContent({}, text, false, NodePrivacyLevel.ALLOW)).toBe('Blue')
    expect(getTextContent({ shouldMaskNode: node => node === option }, text, false, NodePrivacyLevel.ALLOW)).toBe(CENSORED_STRING_MARK)
    document.createElement('div').appendChild(span)
    expect(getTextContent({}, text, false, level)).toBe('Blue')
  })

})
