import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import DetailPanel from '../components/DetailPanel.vue'
import { FormField_SelectFile, FormField_SelectGameCover } from '../configs/resources/base/FormField'
import { Other } from '../configs/resources/other'
import { Software } from '../configs/resources/soft'
import { Novel } from '../configs/resources/novel'

const wrappers: VueWrapper[] = []

afterEach(() => wrappers.splice(0).forEach(wrapper => wrapper.unmount()))

function coverField(resource: Other | Software | Novel) {
  return resource.coverPath.editType
}

describe('Other, Software, and Novel display configuration', () => {
  it('uses ordinary image file filters and enables the software executable icon', () => {
    for (const resource of [new Other(), new Software(), new Novel()]) {
      const field = coverField(resource)
      expect(field).toBeInstanceOf(FormField_SelectFile)
      expect(field).not.toBeInstanceOf(FormField_SelectGameCover)
      expect((field as FormField_SelectFile).filters[0]).toEqual({
        name: '图片文件',
        extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'],
      })
    }
    expect(Software.cardDisplayConfig.showExeIcon).toBe(true)
  })

  it('derives Other format and open count without changing the saved session schema', () => {
    const resource = new Other()
    resource.resourcePath.value = 'C:\\Downloads\\manual.PDF'
    resource.visitedSessions.value = ['2026-12-01T08:00:00.000Z', '2026-12-02T08:00:00.000Z']
    expect(resource.fileFormat).toBe('PDF')
    resource.resourcePath.value = 'C:\\Downloads\\README'
    expect(resource.fileFormat).toBe('无扩展名')
    resource.resourcePath.value = 'C:\\Downloads\\.gitignore'
    expect(resource.fileFormat).toBe('无扩展名')
    resource.resourcePath.value = 'C:\\Downloads\\Documents'
    resource.storageBinding.value = { entryKind: 'directory' }
    expect(resource.fileFormat).toBe('文件夹')
    expect(resource.openCount).toBe(2)
    expect(resource.playCount).toBe(2)
    expect(Other.cardDisplayConfig.stats.map(stat => stat.field)).not.toContain('playTime')
    expect(Other.detailPanelConfig.dataRecords.map(record => record.field)).not.toContain('playTime')
    expect(resource.getSaveData().visitedSessions).toEqual(resource.visitedSessions.value)
    expect(resource.getSaveData()).not.toHaveProperty('fileFormat')
    expect(resource.getSaveData()).not.toHaveProperty('openCount')
  })

  it.each([
    [new Other(), 'file', '从未打开'],
    [new Software(), 'software', '从未运行'],
    [new Novel(), 'novel', '从未阅读'],
  ] as const)('shows the resource-specific never-accessed text for %s', (resource, type, neverAccessed) => {
    const wrapper = mount(DetailPanel, {
      props: { visible: true, type, item: resource },
      global: {
        stubs: {
          'fun-rate': { props: ['comment', 'modelValue'], template: '<div />' },
          'fun-tag': { props: ['text'], template: '<span />' },
        },
      },
    })
    wrappers.push(wrapper)
    expect(wrapper.findAll('.detail-stats .stat-item').map(stat => stat.text()).join(' ')).toContain(neverAccessed)
    expect(wrapper.findAll('.detail-stats .stat-item').map(stat => stat.text()).join(' ')).not.toContain('从未游玩')
  })
})
