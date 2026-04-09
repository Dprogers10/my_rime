<script setup lang="ts">
import { nextTick, ref, toRefs, onMounted, onUnmounted, watch } from 'vue'
import { NPopover, NMenu, NText, NButton, NIcon } from 'naive-ui'
import type { MenuOption } from 'naive-ui'
import { CaretLeft, CaretRight } from '@vicons/fa'
// @ts-ignore
import getCaretCoordinates from 'textarea-caret'
import emojiRegex from 'emoji-regex'
import {
  process,
  changePage,
  selectCandidateOnCurrentPage,
  setIME,
  setOption
} from '../workerAPI'

const props = defineProps<{
  debugMode?: boolean
  active?: boolean
  schemaId?: string
  getTextarea: () => HTMLTextAreaElement | null
  onCommit?: (committed: string) => void
}>()

const {
  debugMode
} = toRefs(props)

const DEFAULT_SCHEMA_ID = 'luna_pinyin'
const ASCII_MODE = 'ascii_mode'
const FULL_SHAPE = 'full_shape'
const EXTENDED_CHARSET = 'extended_charset'
const ASCII_PUNCT = 'ascii_punct'
const EMOJI_SUGGESTION = 'emoji_suggestion'
const FORCE_VERTICAL = 'forceVertical'
const AUTO_COPY = 'autoCopy'

const mouseX = ref<number>(0)
const mouseY = ref<number>(0)
const dragging = ref<boolean>(false)
const dragged = ref<boolean>(false)
const x = ref<number>(0)
const y = ref<number>(0)

const preEditHead = ref<string>('')
const preEditBody = ref<string>('')
const preEditTail = ref<string>('')

const menuOptions = ref<MenuOption[]>([])
const highlighted = ref<number>(0)

const prevDisabled = ref<boolean>(true)
const nextDisabled = ref<boolean>(false)

const loading = ref<boolean>(false)
const initialized = ref<boolean>(false)
const showMenu = ref<boolean>(false)
const xOverflow = ref<boolean>(false)
const exclusiveShift = ref<boolean>(false)
const panelContent = ref<HTMLDivElement | null>(null)
const listenersBound = ref<boolean>(false)
const hostMode = ref<boolean>(false)
const hideComment = ref<boolean | 'emoji'>(false)

const isEnglish = ref<boolean>(false)
const isFullWidth = ref<boolean>(localStorage.getItem(FULL_SHAPE) === 'true')
const isExtendedCharset = ref<boolean>(localStorage.getItem(EXTENDED_CHARSET) === 'true')
const isEnglishPunctuation = ref<boolean>(localStorage.getItem(ASCII_PUNCT) === 'true')
const enableEmoji = ref<boolean>(localStorage.getItem(EMOJI_SUGGESTION) !== 'false')
const forceVertical = ref<boolean>(localStorage.getItem(FORCE_VERTICAL) === 'true')
const autoCopy = ref<boolean>(localStorage.getItem(AUTO_COPY) === 'true')

const basicOptionMap = {
  [ASCII_MODE]: isEnglish,
  [FULL_SHAPE]: isFullWidth,
  [EXTENDED_CHARSET]: isExtendedCharset,
  [ASCII_PUNCT]: isEnglishPunctuation,
  [EMOJI_SUGGESTION]: enableEmoji
}

function resolveTextarea () {
  return props.getTextarea()
}

async function applyOptions () {
  for (const [option, box] of Object.entries(basicOptionMap)) {
    if (option === ASCII_MODE) {
      box.value = false
    }
    await setOption(option, box.value)
  }
}

async function ensureInitialized (schemaId?: string) {
  if (initialized.value) {
    return
  }
  loading.value = true
  await setIME(schemaId || props.schemaId || DEFAULT_SCHEMA_ID)
  await applyOptions()
  initialized.value = true
  loading.value = false
}

async function selectSchema (schemaId?: string) {
  const target = schemaId || props.schemaId || DEFAULT_SCHEMA_ID
  loading.value = true
  await setIME(target)
  await applyOptions()
  loading.value = false
}

async function changeLanguage () {
  const next = !isEnglish.value
  await setOption(ASCII_MODE, next)
  isEnglish.value = next
}

const regex = emojiRegex()
function isEmoji (c: string) {
  regex.lastIndex = 0
  return regex.test(c)
}

function insert (toInsert: string) {
  const textarea = resolveTextarea()
  if (!textarea) {
    return
  }
  const source = textarea.value
  const { selectionStart, selectionEnd } = textarea
  const next = source.slice(0, selectionStart) + toInsert + source.slice(selectionEnd)
  textarea.value = next
  if (autoCopy.value) {
    navigator.clipboard.writeText(next)
  }
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  nextTick(() => {
    textarea.selectionEnd = selectionStart + toInsert.length
  })
}

function commitText (committed: string) {
  if (!committed) {
    return
  }
  if (props.onCommit) {
    props.onCommit(committed)
    return
  }
  insert(committed)
}

function isMobile () {
  return window.matchMedia('(max-width: 640px)').matches
}

async function analyze (result: RIME_RESULT, rimeKey: string) {
  const textarea = resolveTextarea()
  if (!textarea) {
    return
  }
  if (result.state === 0) { // COMMITTED
    showMenu.value = false
    dragged.value = false
    commitText(result.committed)
  } else if (result.state === 1) { // ACCEPTED
    preEditHead.value = result.head
    preEditBody.value = result.body
    preEditTail.value = result.tail
    highlighted.value = result.highlighted
    menuOptions.value = result.candidates.map((candidate, i) => {
      let label = `${result.selectLabels?.[i] || i + 1} ${candidate.text}`
      if (candidate.comment && (hideComment.value === false || (hideComment.value === 'emoji' && !isEmoji(candidate.text)))) {
        label += ' ' + candidate.comment
      }
      return { label, key: i }
    })
    prevDisabled.value = result.page === 0
    nextDisabled.value = result.isLastPage
    if (!showMenu.value) {
      showMenu.value = true
      xOverflow.value = false
    }
    nextTick(() => {
      const panelWidth = panelContent.value?.getBoundingClientRect().width || 0
      if (panelWidth > textarea.getBoundingClientRect().width) {
        xOverflow.value = true
      }
    })
    if (result.committed) {
      commitText(result.committed)
    }
  } else { // REJECTED, UNHANDLED
    showMenu.value = false
    if (result.state === 2 && result.updatedSchema) {
      await selectSchema(result.updatedSchema.split('/')[0])
    }
    if (result.state === 3 && isPrintable(rimeKey)) {
      insert(rimeKey)
    }
  }
  textarea.focus()
}

async function input (rimeKey: string) {
  const result = await process(rimeKey)
  return analyze(result, rimeKey)
}

// begin: code specific to Android Chromium
let androidChromium = false
let acStart = 0
let acEnd = 0
let acText = ''
function onInput (e: Event) {
  if (!androidChromium) {
    return
  }
  const textarea = resolveTextarea()
  if (!textarea || e.target !== textarea) {
    return
  }
  androidChromium = false
  const acNewText = textarea.value
  if (acText.length + 1 === acNewText.length &&
      acText.substring(0, acStart) === acNewText.substring(0, acStart) &&
      acText.substring(acEnd) === acNewText.substring(acEnd + 1)) {
    textarea.value = acText
    nextTick(() => {
      textarea.selectionEnd = acStart
      input(acNewText[acStart])
    })
  }
}
// end: code specific to Android Chromium

const RIME_KEY_MAP: {[key: string]: string | undefined} = {
  Escape: 'Escape',
  F4: 'F4',
  Backspace: 'BackSpace',
  Delete: 'Delete',
  Tab: 'Tab',
  Enter: 'Return',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page_Up',
  PageDown: 'Page_Down',
  Alt: 'Alt_L',
  ArrowUp: 'Up',
  ArrowRight: 'Right',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  '~': 'asciitilde',
  '`': 'quoteleft',
  '!': 'exclam',
  '@': 'at',
  '#': 'numbersign',
  $: 'dollar',
  '%': 'percent',
  '^': 'asciicircum',
  '&': 'ampersand',
  '*': 'asterisk',
  '(': 'parenleft',
  ')': 'parenright',
  '-': 'minus',
  _: 'underscore',
  '+': 'plus',
  '=': 'equal',
  '{': 'braceleft',
  '[': 'bracketleft',
  '}': 'braceright',
  ']': 'bracketright',
  ':': 'colon',
  ';': 'semicolon',
  '"': 'quotedbl',
  "'": 'apostrophe',
  '|': 'bar',
  '\\': 'backslash',
  '<': 'less',
  ',': 'comma',
  '>': 'greater',
  '.': 'period',
  '?': 'question',
  '/': 'slash',
  ' ': 'space'
}

const CONTROL_ALLOWLIST = ['`']

function isPrintable (key: string) {
  return /^[a-z0-9!"#$%&'()*+,./:;<=>?@[\] ^_`{|}~\\-]$/i.test(key)
}

async function debug (e: KeyboardEvent, rimeKey: string) {
  await ensureInitialized(props.schemaId)
  await input(rimeKey);
  (e.target as HTMLElement).focus()
}

async function onKeydown (e: KeyboardEvent) {
  if (props.active === false || debugMode.value || loading.value) {
    return
  }
  const { code, key } = e
  const textarea = resolveTextarea()
  if (!textarea) {
    return
  }
  await ensureInitialized(props.schemaId)
  // begin: code specific to Android Chromium
  if (key === 'Unidentified') {
    androidChromium = true
    acStart = textarea.selectionStart
    acEnd = textarea.selectionEnd
    acText = textarea.value
    return
  }
  // end: code specific to Android Chromium
  if (key === 'Shift') {
    exclusiveShift.value = true
    return
  }
  exclusiveShift.value = false

  const isPrintableKey = isPrintable(key)
  const isAlt = key === 'Alt'
  const hasControl = e.getModifierState('Control')
  const hasMeta = e.getModifierState('Meta')
  const hasAlt = e.getModifierState('Alt')
  const hasShift = e.getModifierState('Shift')
  const isShortcut = hasControl || hasMeta || hasAlt || (hasShift && !isPrintableKey)

  if (!showMenu.value) {
    if (document.activeElement !== textarea || (!isPrintableKey && key !== 'F4')) {
      return
    }
    if (isShortcut && !hasShift && !(hasControl && CONTROL_ALLOWLIST.includes(key))) {
      return
    }
  }
  let rimeKey: string | undefined
  const wrap = (s: string) => `{${s}}`
  if (isShortcut || !isPrintableKey) {
    rimeKey = /^[0-9a-z]$/i.test(key) ? key : RIME_KEY_MAP[key]
    if (rimeKey === undefined) {
      return
    }
    if (isAlt && code === 'AltRight') {
      rimeKey = 'Alt_R'
    }
    const modifiers: string[] = []
    if (hasControl) {
      modifiers.push('Control')
    }
    if (hasMeta) {
      modifiers.push('Meta')
    }
    if (hasAlt && !isAlt) {
      modifiers.push('Alt')
    }
    if (hasShift) {
      modifiers.push('Shift')
    }
    modifiers.push(rimeKey)
    rimeKey = wrap(modifiers.join('+'))
  } else if (code.startsWith('Numpad')) {
    rimeKey = wrap(`KP_${code.substring(6)}`)
  } else {
    rimeKey = key
  }

  if (!dragged.value) {
    const box = textarea.getBoundingClientRect()
    const caret: { top: number, left: number, height: number } = getCaretCoordinates(textarea, textarea.selectionStart)
    x.value = box.x + caret.left
    y.value = isMobile() ? 8 : box.y + caret.top + caret.height - textarea.scrollTop
  }
  e.preventDefault()
  input(rimeKey)
}

function onKeyup (e: KeyboardEvent) {
  if (props.active === false || debugMode.value || loading.value) {
    return
  }
  const { key } = e
  if (key === 'Shift' && exclusiveShift.value) {
    changeLanguage()
  }
  exclusiveShift.value = false
  if (showMenu.value) {
    input(`{Release+${RIME_KEY_MAP[key] || key}}`)
  }
}

async function onClick (key: number) {
  const result = JSON.parse(await selectCandidateOnCurrentPage(key))
  return analyze(result, '')
}

async function onPageChange (backward: boolean) {
  const result = JSON.parse(await changePage(backward))
  return analyze(result, '')
}

function singleTouch (e: TouchEvent) {
  return e.touches.length === 1 ? e.touches[0] : undefined
}

function handleDown (clientX: number, clientY: number, panelLeft: number) {
  mouseX.value = clientX
  mouseY.value = clientY
  x.value = panelLeft
  dragging.value = true
}

function onMousedown (e: MouseEvent) {
  handleDown(e.clientX, e.clientY, (e.currentTarget as HTMLElement).getBoundingClientRect().left)
}

function onTouchstart (e: TouchEvent) {
  const touch = singleTouch(e)
  if (!touch) {
    return
  }
  handleDown(touch.clientX, touch.clientY, (e.currentTarget as HTMLElement).getBoundingClientRect().left)
}

function handleMove (clientX: number, clientY: number) {
  if (!dragging.value) {
    return
  }
  dragged.value = true
  x.value += clientX - mouseX.value
  y.value += clientY - mouseY.value
  mouseX.value = clientX
  mouseY.value = clientY
}

function onMousemove (e: MouseEvent) {
  handleMove(e.clientX, e.clientY)
}

function onTouchmove (e: TouchEvent) {
  const touch = singleTouch(e)
  touch && handleMove(touch.clientX, touch.clientY)
}

function onMouseupOrTouchend () {
  dragging.value = false
}

function bindGlobalListeners () {
  if (listenersBound.value) {
    return
  }
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('keyup', onKeyup)
  document.addEventListener('mousemove', onMousemove)
  document.addEventListener('touchmove', onTouchmove)
  document.addEventListener('mouseup', onMouseupOrTouchend)
  document.addEventListener('touchend', onMouseupOrTouchend)
  document.addEventListener('input', onInput, true)
  listenersBound.value = true
}

function unbindGlobalListeners () {
  if (!listenersBound.value) {
    return
  }
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('keyup', onKeyup)
  document.removeEventListener('mousemove', onMousemove)
  document.removeEventListener('touchmove', onTouchmove)
  document.removeEventListener('mouseup', onMouseupOrTouchend)
  document.removeEventListener('touchend', onMouseupOrTouchend)
  document.removeEventListener('input', onInput, true)
  listenersBound.value = false
}

watch(() => props.active, async (active) => {
  if (active === false) {
    unbindGlobalListeners()
    showMenu.value = false
    return
  }
  await ensureInitialized(props.schemaId)
  bindGlobalListeners()
}, {
  immediate: true
})

watch(() => props.schemaId, (schemaId, oldSchemaId) => {
  if (!schemaId || schemaId === oldSchemaId || !initialized.value) {
    return
  }
  selectSchema(schemaId)
})

watch(() => [props.getTextarea, props.onCommit], () => {
  hostMode.value = Boolean(props.getTextarea && props.onCommit)
}, {
  immediate: true
})

onMounted(() => {
  hostMode.value = Boolean(props.getTextarea && props.onCommit)
})

onUnmounted(() => {
  unbindGlobalListeners()
})

defineExpose({
  debug
})
</script>

<template>
  <n-popover
    :show="showMenu"
    :show-arrow="false"
    :x="x"
    :y="y"
    :flip="!dragging"
    placement="bottom-start"
    trigger="manual"
    style="cursor: move"
    @mousedown="onMousedown"
    @touchstart="onTouchstart"
  >
    <div ref="panelContent">
      <n-text type="success">
        {{ preEditHead }}
      </n-text>&nbsp;
      <n-text type="info">
        {{ preEditBody }}
      </n-text>&nbsp;
      {{ preEditTail }}
      <n-menu
        v-show="menuOptions.length"
        :options="menuOptions"
        :mode="forceVertical || isMobile() || xOverflow ? 'vertical' : 'horizontal'"
        :value="highlighted"
        @update:value="onClick"
      />
      <n-button
        text
        :disabled="prevDisabled"
      >
        <n-icon
          :component="CaretLeft"
          @click="onPageChange(true)"
        />
      </n-button>
      <n-button
        text
        :disabled="nextDisabled"
      >
        <n-icon
          :component="CaretRight"
          @click="onPageChange(false)"
        />
      </n-button>
    </div>
  </n-popover>
</template>

<style>
.n-menu-item-content-header {
  overflow: visible!important;
}
</style>
