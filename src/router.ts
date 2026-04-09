import { createRouter, createWebHistory } from 'vue-router'
import MainView from './views/MainView.vue'
import HostDemoView from './views/HostDemoView.vue'

const routes = [
  { path: '/', name: 'Main', component: MainView },
  { path: '/host-demo', name: 'HostDemo', component: HostDemoView }
]

function findBaseURL (entryPath: string) {
  return entryPath.substring(0, entryPath.lastIndexOf('/'))
}

const router = createRouter({
  history: createWebHistory(findBaseURL(window.location.pathname)),
  routes
})

export default router
