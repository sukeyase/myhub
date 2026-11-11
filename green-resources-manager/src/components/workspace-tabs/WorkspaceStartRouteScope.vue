<template>
  <slot />
</template>

<script setup lang="ts">
import { provide } from 'vue'
import {
  WorkspaceStartRouteNavigationKey,
  type WorkspaceStartNavigationApi,
  type WorkspaceStartRouteCapture,
  type WorkspaceStartRouteNavigationMethod,
  type WorkspaceStartRouteNavigationScope,
} from '../../composables/useWorkspaceStartNavigation'
import type { RouteLocationRaw } from 'vue-router'

const props = defineProps<{
  tabId: string
  navigation: WorkspaceStartNavigationApi
}>()

const scope: WorkspaceStartRouteNavigationScope = {
  capture: () => props.navigation.captureChildRoute(props.tabId),
  isCurrent: (capture: WorkspaceStartRouteCapture | null) =>
    props.navigation.isChildRouteCaptureCurrent(props.tabId, capture),
  navigate: (
    method: WorkspaceStartRouteNavigationMethod,
    location: RouteLocationRaw,
    capture: WorkspaceStartRouteCapture | null,
  ) => props.navigation.navigateChildRoute(props.tabId, capture, location, method),
}

provide(WorkspaceStartRouteNavigationKey, scope)
</script>
