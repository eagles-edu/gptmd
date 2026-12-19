<template>
  <PatientEncounter />
</template>

<script setup lang="ts">
import { defineAsyncComponent } from 'vue'

const PatientEncounter = defineAsyncComponent(() => import('~/components/PatientEncounter.vue'))
</script>
