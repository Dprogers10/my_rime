<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { NButton, NCard, NSpace, NText } from 'naive-ui'
import MyPanel from '../components/MyPanel.vue'
import { init, setLoading } from '../control'

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const panelOpen = ref<boolean>(false)

function getHostTextarea () {
  return textareaRef.value
}

function insertIntoHostTextarea (committed: string) {
  const textarea = textareaRef.value
  if (!textarea) {
    return
  }
  const { selectionStart, selectionEnd } = textarea
  const next = textarea.value.slice(0, selectionStart) + committed + textarea.value.slice(selectionEnd)
  textarea.value = next
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  nextTick(() => {
    textarea.selectionStart = selectionStart + committed.length
    textarea.selectionEnd = selectionStart + committed.length
    textarea.focus()
  })
}

async function togglePanel () {
  panelOpen.value = !panelOpen.value
  if (!panelOpen.value) {
    return
  }
  setLoading(true)
  await init()
  setLoading(false)
  nextTick(() => {
    textareaRef.value?.focus()
  })
}
</script>

<template>
  <n-space
    vertical
    class="my-column"
  >
    <n-card title="Host-style compact IME demo">
      <n-space
        vertical
        size="small"
      >
        <n-text depth="3">
          This demo keeps a normal host textarea and toggles a compact IME panel with the 汉字 button.
        </n-text>
        <div class="host-input-row">
          <textarea
            ref="textareaRef"
            placeholder="Host textarea"
            class="host-textarea"
          />
          <n-button
            secondary
            type="primary"
            @click="togglePanel"
          >
            {{ panelOpen ? '关闭汉字' : '汉字' }}
          </n-button>
        </div>
        <div
          v-if="panelOpen"
          class="compact-ime-shell"
        >
          <n-text depth="3">Compact IME panel is active. Type in the textarea.</n-text>
          <my-panel
            :active="panelOpen"
            :get-textarea="getHostTextarea"
            :on-commit="insertIntoHostTextarea"
          />
        </div>
      </n-space>
    </n-card>
  </n-space>
</template>

<style scoped>
.host-input-row {
  display: flex;
  gap: 8px;
  align-items: flex-end;
}

.host-textarea {
  flex: 1;
  border: 1px solid var(--n-border-color);
  border-radius: 6px;
  min-height: 88px;
  padding: 8px;
  font-size: 16px;
  resize: vertical;
}

.compact-ime-shell {
  border: 1px solid var(--n-border-color);
  border-radius: 8px;
  padding: 8px 12px;
}
</style>
