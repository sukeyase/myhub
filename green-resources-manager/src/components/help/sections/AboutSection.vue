<template>
  <HelpSection
    title="关于我们"
    subtitle="了解 GreenResourcesManager 的更多信息">
    <!-- 项目简介展示区域 -->
    <div class="about-project">
      <div class="showcase-header">
        <h2 class="showcase-title">关于本项目</h2>
      </div>
      <div class="project-content">
        <p class="project-description">
          GreenResourcesManager 是一款 Windows 本地多媒体资源管理器，统一管理游戏、漫画、图片、视频、音频、小说、网站等资源，并附带游戏化元素。项目采用 MIT 协议开源。
        </p>
        <div class="project-links">
          <div class="project-link-item" @click="openExternalLink('https://github.com/sukeyase/resourcemanage')">
            <div class="link-content">
              <span class="link-title">GitHub</span>
              <span class="link-subtitle">项目仓库</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </HelpSection>
</template>

<script setup lang="ts">
import HelpSection from '../HelpSection.vue'
import { useHelpUtils } from '../../../composables/useHelpUtils'

const { openExternalLink } = useHelpUtils()
</script>
