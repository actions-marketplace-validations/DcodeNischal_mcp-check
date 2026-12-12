import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { PAGE_TITLES } from '../page-titles'
import App from './App.vue'
import './style.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('./pages/Home.vue'), meta: { title: PAGE_TITLES.home } },
    { path: '/r/:id', component: () => import('./pages/SharedReport.vue') },
    { path: '/p/:id', component: () => import('./pages/PrivateReport.vue') },
    { path: '/servers', component: () => import('./pages/Directory.vue'), meta: { title: PAGE_TITLES.servers } },
    { path: '/trends', component: () => import('./pages/Trends.vue'), meta: { title: PAGE_TITLES.trends } },
    { path: '/compare', component: () => import('./pages/Compare.vue'), meta: { title: PAGE_TITLES.compare } },
    { path: '/methodology', component: () => import('./pages/Methodology.vue'), meta: { title: PAGE_TITLES.methodology } },
    { path: '/:rest(.*)*', component: () => import('./pages/Home.vue') },
  ],
  // Back and forward return to where you were; changing filters or pickers on a page doesn't move it.
  scrollBehavior: async (to, from, saved) => {
    if (!saved) return to.path === from.path ? false : { top: 0 }
    // Lists load after the page does: wait (briefly) until it's long enough to scroll back down.
    for (let i = 0; i < 30 && document.documentElement.scrollHeight < saved.top + innerHeight; i++) await new Promise((r) => setTimeout(r, 50))
    return saved
  },
})

// Report pages set their own title once the report has loaded.
router.afterEach((to) => {
  if (typeof to.meta.title === 'string') document.title = to.meta.title
})

createApp(App).use(router).mount('#app')
