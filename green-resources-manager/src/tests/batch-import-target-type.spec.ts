import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import Badge from '../components/batch-import/BatchImportConflictBadge.vue'
import { classifyImportCandidate, executeBatchImport } from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP as classes } from '../configs/batchImportResourceMap'
import type { ImportCandidate } from '../types/batch-import'

const pdf: ImportCandidate = {
  absolutePath: '/synthetic/reader.pdf', relativePath: 'reader.pdf', name: 'reader.pdf',
  kind: 'file', extension: '.pdf', suggestedResourceType: null, warning: null,
}
const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: { common: { warning: 'Warning', batchImport: { typeMismatch: 'Type mismatch' } } } } })

describe('Target page is authoritative for ambiguous PDF import', () => {
  it('classifies accepted PDF as importable on Novel despite no unique scanner suggestion', () => {
    expect(classifyImportCandidate(pdf, classes.Novel).code).toBe('importable')
  })
  it('keeps incompatible extensions rejected', () => {
    expect(classifyImportCandidate({ ...pdf, extension: '.exe' }, classes.Novel).code).toBe('type_mismatch')
  })
  it('does not label accepted Novel PDF as unsupported', () => {
    const w = mount(Badge, { props: { candidate: pdf, descriptor: classes.Novel }, global: { plugins: [i18n] } })
    expect(w.find('[role="status"]').exists()).toBe(false)
    w.unmount()
  })
  it('retains real target mismatch and scanner warnings', () => {
    const w = mount(Badge, { props: { candidate: { ...pdf, extension: '.exe' }, descriptor: classes.Novel }, global: { plugins: [i18n] } })
    expect(w.text()).toBe('Type mismatch')
    w.unmount()
    const warning = mount(Badge, { props: { candidate: { ...pdf, warning: { code: 'TEST', message: 'Synthetic warning' } }, descriptor: classes.Novel }, global: { plugins: [i18n] } })
    expect(warning.text()).toBe('Synthetic warning')
    warning.unmount()
  })
  it('imports accepted PDF as Novel without relying on scanner suggestion', async () => {
    const rows: any[] = []
    const save = vi.fn().mockResolvedValue(undefined)
    const result = await executeBatchImport({ candidates: [pdf], commonTags: [], rootPath: '/synthetic', pageResourceType: 'Novel' }, {
      resourceClassMap: classes, getExistingItems: () => rows, isElectron: false,
      createStorageBinding: vi.fn().mockResolvedValue({ success: false }),
    }, save)
    expect(result.succeeded).toBe(1)
    expect(result.skipped).toBe(0)
    expect(save).toHaveBeenCalledOnce()
  })
})
