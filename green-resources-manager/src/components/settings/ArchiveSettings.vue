<template>
  <div class="settings-section">
    <fieldset class="settings-grid" :disabled="exitLocked">
      <div class="setting-item">
        <label class="setting-label">
          <span class="setting-title">压缩包密码本</span>
          <span class="setting-desc">解压加密压缩包时，系统会自动尝试密码本中的密码。每行一个密码。</span>
        </label>
      </div>
      
      <div class="password-editor-container">
        <div class="password-editor-header">
          <span class="password-count">{{ hasLoaded ? `共 ${passwords.length} 个密码` : '密码本尚未载入' }}</span>
          <div class="password-actions">
            <button class="btn-add" @click="addPassword" :disabled="!hasLoaded">添加密码</button>
            <button class="btn-save" @click="savePasswords" :disabled="isSaving || !hasLoaded">
              {{ isSaving ? '保存中...' : '保存' }}
            </button>
          </div>
        </div>
        
        <div v-if="!hasLoaded" class="password-load-status" role="status">
          <p v-if="isLoading">正在读取密码本...</p>
          <template v-else>
            <p>密码本尚未读取成功。请重试后再编辑。</p>
            <button class="btn-retry" @click="loadPasswords">重新读取</button>
          </template>
        </div>
        <div v-else-if="loadError" class="password-load-status" role="status">
          重新读取失败，当前编辑内容已保留。
          <button class="btn-retry" @click="loadPasswords" :disabled="isLoading">重新读取</button>
        </div>
        <div class="password-list">
          <div 
            v-for="(password, index) in passwords" 
            :key="index"
            class="password-item"
          >
            <input
              :value="password"
              type="text"
              class="password-input"
              placeholder="输入密码"
              @input="editPassword(index, $event.target.value)"
            />
            <button class="btn-remove" @click="removePassword(index)" title="删除">×</button>
          </div>
          
          <div v-if="hasLoaded && passwords.length === 0" class="empty-passwords">
            <p>暂无密码，点击"添加密码"添加常用密码</p>
          </div>
        </div>
        
        <div class="password-editor-footer">
          <div class="footer-actions">
            <button class="btn-open-folder" @click="openPasswordFolder">打开密码文件夹</button>
            <button class="btn-open-file" @click="openPasswordFile">打开密码文件</button>
          </div>
        </div>
      </div>
    </fieldset>
  </div>
</template>

<script lang="ts">
import notify from '../../utils/NotificationService.ts'
import { useArchiveSettingsDraft } from '../../composables/useArchiveSettingsDraft'

export default {
  name: 'ArchiveSettings',
  props: { settings: { type: Object, required: true } },
  emits: ['update:settings'],
  setup() {
    return useArchiveSettingsDraft(window.electronAPI || {}, (kind, title, message) => notify.toast(kind, title, message))
  }
}
</script>

<style scoped>
.settings-section {
  border-bottom: 1px solid var(--border-color);
  padding: 30px;
  transition: border-color 0.3s ease;
}

.settings-grid {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 0;
  border-bottom: 1px solid var(--bg-tertiary);
}

.setting-label {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.setting-title {
  font-weight: 600;
  color: var(--text-primary);
  font-size: 1rem;
}

.setting-desc {
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.password-editor-container {
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 20px;
}

.password-editor-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-color);
}

.password-count {
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.password-actions {
  display: flex;
  gap: 10px;
}

.btn-add,
.btn-save,
.btn-retry {
  padding: 8px 16px;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 500;
  transition: all 0.3s ease;
}

.btn-add {
  background: var(--accent-color);
  color: white;
}

.btn-add:hover {
  background: var(--accent-hover);
}

.btn-save,
.btn-retry {
  background: #10b981;
  color: white;
}

.btn-save:hover:not(:disabled) {
  background: #059669;
}

.btn-save:disabled,
.btn-add:disabled,
.btn-retry:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.password-list {
  max-height: 1000px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}

.password-item {
  display: flex;
  gap: 10px;
  align-items: center;
}

.password-input {
  flex: 1;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-color);
  color: var(--text-primary);
  font-size: 0.9rem;
  transition: all 0.3s ease;
}

.password-input:focus {
  outline: none;
  border-color: var(--accent-color);
  box-shadow: 0 0 0 3px rgba(102, 192, 244, 0.1);
}

.btn-remove {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 6px;
  background: #ef4444;
  color: white;
  font-size: 20px;
  font-weight: bold;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.3s ease;
  flex-shrink: 0;
}

.btn-remove:hover {
  background: #dc2626;
}

.empty-passwords {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-secondary);
}

.empty-passwords p {
  margin: 0;
  font-size: 0.9rem;
}

.password-editor-footer {
  padding-top: 16px;
  border-top: 1px solid var(--border-color);
}

.footer-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.btn-open-folder,
.btn-open-file {
  padding: 8px 16px;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 500;
  transition: all 0.3s ease;
}

.btn-open-folder {
  background: #10b981;
  color: white;
}

.btn-open-folder:hover {
  background: #059669;
}

.btn-open-file {
  background: #3b82f6;
  color: white;
}

.btn-open-file:hover {
  background: #2563eb;
}
</style>

