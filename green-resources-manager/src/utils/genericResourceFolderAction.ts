/**
 * genericResourceFolderAction — GenericResourceView folder entry helper
 *
 * 从 GenericResourceView.vue 的 case 'folder': 中抽取。
 * 验证并打开文件所在文件夹或文件夹本身，通过 executeGuardedResourceAction 守卫。
 *
 * resolvedPath 仅用于本次 shell API 调用，禁止写回 item、模型或数据库。
 * shell/API 失败时 callback 通过 throw 传播给 guard，由外层统一通知。
 */
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'

/**
 * @param item 资源对象（来自 GenericResourceView）
 * @param notify Toast 通知服务（至少包含 toast 方法）
 * @param isElectronEnvironment 是否在 Electron 环境中
 * @param electronAPI window.electronAPI
 */
export async function executeResourceFolderAction(
  item: any,
  notify: { toast: (type: string, title: string, message: string) => void },
  isElectronEnvironment: boolean,
  electronAPI: any,
  getResourceFilePath: (item: any) => string | null,
): Promise<void> {
  const filePath = getResourceFilePath(item)
  const folderPath = BaseResources.extractPrimitiveValue(item.folderPath?.value ?? item.folderPath)
  const path = filePath || folderPath
  if (!path || !path.trim()) {
    notify.toast('error', '打开失败', '未找到资源路径')
    return
  }
  if (!isElectronEnvironment || !electronAPI) {
    notify.toast('error', '打开失败', '当前环境不支持')
    return
  }

  const resourceType =
    BaseResources.extractPrimitiveValue(item.resourceType?.value ?? item.resourceType) ?? 'other'

  await executeGuardedResourceAction(item, resourceType, async (resolvedPath: string) => {
    if (filePath && electronAPI.openFileFolder) {
      const result = await electronAPI.openFileFolder(resolvedPath)
      if (!result.success) {
        // API failure → reject so guard/Coordinator gets ACTION_FAILED, not RETRY_OK
        throw new Error(result.error || 'SHELL_API_FAILED')
      }
      // success toast only on real success
      notify.toast('success', '已打开', '已打开文件所在文件夹')
    } else if (folderPath && electronAPI.openFolder) {
      const result = await electronAPI.openFolder(resolvedPath)
      if (!result.success) {
        throw new Error(result.error || 'SHELL_API_FAILED')
      }
      notify.toast('success', '已打开', '已打开文件夹')
    } else {
      throw new Error('API 不可用')
    }
  }).catch((err: Error) => {
    notify.toast('error', '打开失败', err.message || '未知错误')
  })
}
