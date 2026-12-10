<template>
  <RouterLink :to="to" custom v-slot="{ href }">
    <a :href="href" @click="follow"><slot /></a>
  </RouterLink>
</template>

<script setup lang="ts">
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useWorkspaceStartRouteNavigation } from '../../composables/useWorkspaceStartNavigation'

const props = defineProps<{ to: RouteLocationRaw }>()
const navigation = useWorkspaceStartRouteNavigation(useRouter())

function follow(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  void navigation.push(props.to)
}
</script>
