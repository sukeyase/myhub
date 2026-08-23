<template>
  <HelpSection
    title="问题反馈"
    subtitle="有问题？在这里反馈！">
    <DetailCard title="问题反馈渠道">
      <div class="contact-methods">
        <div class="contact-method">
                    <div class="contact-details">
            <h4>GitHub Issues</h4>
            <p>如果您发现 bug 或有技术问题，可以在 GitHub Issues 中反馈</p>
            <span @click="openExternalLink(GITHUB_REPO.issuesUrl)" class="external-link">
              {{ GITHUB_REPO.issuesUrl }}
            </span>
          </div>
        </div>
      </div>
    </DetailCard>
  </HelpSection>
</template>

<script setup lang="ts">
import HelpSection from '../HelpSection.vue'
import DetailCard from '../../DetailCard.vue'
import { useHelpUtils } from '../../../composables/useHelpUtils'
import { GITHUB_REPO } from '../../../utils/constants'

const { openExternalLink } = useHelpUtils()
</script>
