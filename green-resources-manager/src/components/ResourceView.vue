<template>
  <div class="resource-view-wrapper">
    <!-- 所有页面都使用通用组件（根据配置自动生成） -->
    <GenericResourceView 
      :key="pageConfig.id"
      :page-config="pageConfig"
    />
  </div>
</template>

<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { PageConfig } from '../types/page';
import GenericResourceView from './GenericResourceView.vue';

export default defineComponent({
  name: 'ResourceView',
  components: {
    GenericResourceView
  },
  props: {
    pageConfig: {
      type: Object as PropType<PageConfig>,
      required: true
    }
  }
});
</script>

<style scoped>
.resource-view-wrapper {
  height: 100%;
  width: 100%;
}
</style>
