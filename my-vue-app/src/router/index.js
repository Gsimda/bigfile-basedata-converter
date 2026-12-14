import { createRouter, createWebHashHistory } from 'vue-router'
import { getAccessToken } from '../api/http'

const routes = [
  { path: '/login', name: 'login', component: () => import('../views/LoginView.vue'), meta: { public: true } },
  { path: '/', name: 'home', component: () => import('../views/HomeView.vue') },
  { path: '/old', name: 'old', component: () => import('../views/OldView.vue') },
  { path: '/new', name: 'new', component: () => import('../views/NewView.vue') },
  { path: '/upload', name: 'upload', component: () => import('../views/UploadView.vue') }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

router.beforeEach(to => {
  if (to.meta.public) return true
  if (!getAccessToken()) return { name: 'login', query: { redirect: to.fullPath } }
  return true
})

export default router
