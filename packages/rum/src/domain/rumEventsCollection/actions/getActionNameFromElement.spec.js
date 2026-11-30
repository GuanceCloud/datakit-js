import {
  DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE,
  ACTION_NAME_PLACEHOLDER,
  getActionNameFromElement
} from './getActionNameFromElement'
import { NodePrivacyLevel } from '../../../constants'

describe('getActionNameFromElement', () => {
  it('should prefer programmatic action names from ancestors', () => {
    const wrapper = document.createElement('div')
    wrapper.setAttribute(DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE, 'Checkout')
    const button = document.createElement('button')
    wrapper.appendChild(button)

    expect(getActionNameFromElement(button)).toBe('Checkout')
  })

  it('should resolve names from associated labels and aria-labelledby', () => {
    const root = document.createElement('div')

    const label = document.createElement('label')
    label.htmlFor = 'email-id'
    label.innerText = 'Email Address'
    root.appendChild(label)

    const input = document.createElement('input')
    input.id = 'email-id'
    root.appendChild(input)

    const caption = document.createElement('span')
    caption.id = 'caption-id'
    caption.innerText = 'Delete item'
    root.appendChild(caption)

    const iconButton = document.createElement('button')
    iconButton.setAttribute('aria-labelledby', 'caption-id')
    root.appendChild(iconButton)

    document.body.appendChild(root)

    expect(getActionNameFromElement(input)).toBe('Email Address')
    expect(getActionNameFromElement(iconButton)).toBe('Delete item')

    root.remove()
  })

  it('should support a custom programmatic action attribute', () => {
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-action-name', 'Custom Checkout')
    const button = document.createElement('button')
    button.innerText = 'Ignored Text'
    wrapper.appendChild(button)

    expect(
      getActionNameFromElement(button, {
        actionNameAttribute: 'data-action-name'
      })
    ).toBe('Custom Checkout')
  })

  it('should use priority attributes like value and aria-label before text fallback', () => {
    const input = document.createElement('input')
    input.setAttribute('type', 'submit')
    input.value = 'Pay now'

    const region = document.createElement('div')
    region.setAttribute('aria-label', 'Close panel')
    region.innerText = 'Ignored text'

    expect(getActionNameFromElement(input)).toBe('Pay now')
    expect(getActionNameFromElement(region)).toBe('Close panel')
  })

  it('should fall back to placeholder and truncate long names', () => {
    const input = document.createElement('input')
    input.setAttribute('placeholder', 'Email Address')

    const longTextButton = document.createElement('button')
    longTextButton.innerText = 'A'.repeat(120)

    expect(getActionNameFromElement(input)).toBe('Email Address')
    expect(getActionNameFromElement(longTextButton)).toBe(
      'A'.repeat(100) + ' [...]'
    )
  })

  it('should not use textual fallback for contenteditable elements', () => {
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    editable.innerText = 'Editable text'

    expect(getActionNameFromElement(editable)).toBe('')
  })

  it('should stop looking past the nearest form boundary', () => {
    const outer = document.createElement('div')
    outer.innerText = 'Outer container'
    const form = document.createElement('form')
    const field = document.createElement('input')
    form.appendChild(field)
    outer.appendChild(form)

    expect(getActionNameFromElement(field)).toBe('')
  })

  it('should use select option text, alt and title strategies', () => {
    const select = document.createElement('select')
    const option = document.createElement('option')
    option.innerText = 'First Option'
    select.appendChild(option)

    const image = document.createElement('img')
    image.setAttribute('alt', 'Product image')

    const titled = document.createElement('div')
    titled.setAttribute('title', 'Tooltip action')

    expect(getActionNameFromElement(select)).toBe('First Option')
    expect(getActionNameFromElement(image)).toBe('Product image')
    expect(getActionNameFromElement(titled)).toBe('Tooltip action')
  })

  it('should trim and normalize whitespace in discovered names', () => {
    const wrapper = document.createElement('div')
    wrapper.setAttribute(
      DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE,
      '  Save   Changes  '
    )

    const button = document.createElement('button')
    button.innerText = '  Save \n  Changes  '
    wrapper.appendChild(button)

    expect(getActionNameFromElement(button)).toBe('Save Changes')
  })

  describe('action name privacy', () => {
    const privacyConfiguration = {
      enablePrivacyForActionName: true,
      defaultPrivacyLevel: NodePrivacyLevel.ALLOW
    }

    it('should replace a masked automatic action name with a fixed placeholder', () => {
      const button = document.createElement('button')
      button.innerText = 'Customer account 42'

      expect(
        getActionNameFromElement(
          button,
          privacyConfiguration,
          false,
          NodePrivacyLevel.MASK
        )
      ).toBe(ACTION_NAME_PLACEHOLDER)
    })

    it('should preserve an explicitly declared action name on a masked element', () => {
      const button = document.createElement('button')
      button.setAttribute(
        DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE,
        'Open account'
      )
      button.innerText = 'Customer account 42'

      expect(
        getActionNameFromElement(
          button,
          privacyConfiguration,
          false,
          NodePrivacyLevel.MASK
        )
      ).toBe('Open account')
    })

    it('should exclude masked descendants from an allowed textual action name', () => {
      const button = document.createElement('button')
      button.appendChild(document.createTextNode('Open account'))
      const secret = document.createElement('span')
      secret.setAttribute('data-gc-privacy', 'mask')
      secret.appendChild(document.createTextNode('Customer 42'))
      button.appendChild(secret)
      document.body.appendChild(button)

      try {
        expect(
          getActionNameFromElement(
            button,
            privacyConfiguration,
            false,
            NodePrivacyLevel.ALLOW
          )
        ).toBe('Open account')
      } finally {
        button.remove()
      }
    })

    it('should mask a standard action attribute inherited from a masked ancestor', () => {
      const parent = document.createElement('div')
      parent.setAttribute('data-gc-privacy', 'mask')
      parent.setAttribute('aria-label', 'Customer account 42')
      const target = document.createElement('span')
      target.setAttribute('data-gc-privacy', 'allow')
      parent.appendChild(target)
      document.body.appendChild(parent)

      try {
        expect(
          getActionNameFromElement(
            target,
            privacyConfiguration,
            false,
            NodePrivacyLevel.ALLOW
          )
        ).toBe(ACTION_NAME_PLACEHOLDER)
      } finally {
        parent.remove()
      }
    })

    it('should mask standard attributes on private form controls', () => {
      const input = document.createElement('input')
      input.setAttribute('placeholder', 'Customer account 42')

      expect(
        getActionNameFromElement(
          input,
          {
            enablePrivacyForActionName: true,
            defaultPrivacyLevel: NodePrivacyLevel.MASK_USER_INPUT
          },
          false,
          NodePrivacyLevel.MASK_USER_INPUT
        )
      ).toBe(ACTION_NAME_PLACEHOLDER)
    })

    it('should keep the legacy textual name when privacy is disabled', () => {
      const button = document.createElement('button')
      button.innerText = 'Customer account 42'

      expect(
        getActionNameFromElement(
          button,
          { enablePrivacyForActionName: false },
          false,
          NodePrivacyLevel.MASK
        )
      ).toBe('Customer account 42')
    })
  })

  describe('shadow DOM support', () => {
    it('should extract text from an element inside a shadow root', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const button = document.createElement('button')
      button.innerText = 'Shadow Button'
      shadowRoot.appendChild(button)
      document.body.appendChild(host)

      expect(getActionNameFromElement(button)).toBe('Shadow Button')

      host.remove()
    })

    it('should find a programmatic action name across a shadow boundary', () => {
      const host = document.createElement('div')
      host.setAttribute(
        DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE,
        'Host Action'
      )
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const target = document.createElement('span')
      shadowRoot.appendChild(target)

      expect(getActionNameFromElement(target)).toBe('Host Action')
    })

    it('should resolve aria-labelledby inside the same shadow root', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const label = document.createElement('span')
      label.id = 'shadow-label'
      label.innerText = 'Save Data'
      const button = document.createElement('button')
      button.setAttribute('aria-labelledby', 'shadow-label')
      shadowRoot.appendChild(label)
      shadowRoot.appendChild(button)

      expect(getActionNameFromElement(button)).toBe('Save Data')
    })

    it('should only use semantic names for shadow DOM actions', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const row = document.createElement('div')
      const type = document.createElement('span')
      type.innerText = '对公付款'
      const amount = document.createElement('span')
      amount.innerText = '￥4,910.73'
      const documentNumber = document.createElement('span')
      documentNumber.innerText = 'DGFK2608240101'
      row.appendChild(type)
      row.appendChild(amount)
      row.appendChild(documentNumber)
      shadowRoot.appendChild(row)
      document.body.appendChild(host)

      expect(getActionNameFromElement(amount, undefined, true)).toBe('')

      host.remove()
    })

    it('should keep single-character native button text in shadow DOM', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const button = document.createElement('button')
      button.innerText = '思'
      shadowRoot.appendChild(button)
      document.body.appendChild(host)

      expect(getActionNameFromElement(button, undefined, true)).toBe('思')

      host.remove()
    })

    it('should preserve aria labels on complex shadow DOM controls', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const button = document.createElement('button')
      button.setAttribute('aria-label', '关闭付款单')
      const decorations = ['icon', 'label', 'spinner']
      decorations.forEach((className) => {
        const decoration = document.createElement('span')
        decoration.className = className
        button.appendChild(decoration)
      })
      shadowRoot.appendChild(button)
      document.body.appendChild(host)

      expect(getActionNameFromElement(button, undefined, true)).toBe(
        '关闭付款单'
      )

      host.remove()
    })

    it('should keep semantic link text for shadow DOM actions', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const link = document.createElement('a')
      link.href = '#payment'
      const label = document.createElement('span')
      label.innerText = '查看付款详情'
      link.appendChild(label)
      shadowRoot.appendChild(link)
      document.body.appendChild(host)

      expect(getActionNameFromElement(label, undefined, true)).toBe(
        '查看付款详情'
      )

      host.remove()
    })

    it('should preserve programmatic names on non-semantic shadow DOM containers', () => {
      const host = document.createElement('div')
      const shadowRoot = host.attachShadow({ mode: 'open' })
      const card = document.createElement('div')
      card.setAttribute(
        DEFAULT_PROGRAMMATIC_ACTION_NAME_ATTRIBUTE,
        '打开付款单'
      )
      const amount = document.createElement('span')
      amount.innerText = '￥4,910.73'
      card.appendChild(amount)
      shadowRoot.appendChild(card)

      expect(getActionNameFromElement(amount, undefined, true)).toBe(
        '打开付款单'
      )
    })

    it('should keep the existing textual fallback for normal DOM actions', () => {
      const target = document.createElement('span')
      target.innerText = '思'

      expect(getActionNameFromElement(target)).toBe('思')
    })

    it('should keep the existing link naming order for normal DOM actions', () => {
      const link = document.createElement('a')
      link.href = '#payment'
      const label = document.createElement('span')
      label.innerText = '查看付款'
      const badge = document.createElement('span')
      badge.innerText = '附加信息'
      link.appendChild(label)
      link.appendChild(badge)
      document.body.appendChild(link)

      expect(getActionNameFromElement(label)).toBe('查看付款')
      expect(getActionNameFromElement(label, undefined, true)).toBe(
        '查看付款附加信息'
      )

      link.remove()
    })
  })
})
