<template>
  <div class="home">
    <h2>工作台</h2>
    <p v-if="user">当前用户：<b>{{ user.username || user }}</b>（access token 校验通过）</p>
    <p v-else>正在拉取用户信息…</p>
    <nav>
      <router-link to="/old">旧视图 · 数据窗口</router-link>
      <router-link to="/new">视图管理 · 新视图</router-link>
      <router-link to="/upload">分片上传</router-link>
    </nav>
    <button @click="onLogout">退出登录</button>
  </div>
</template>

<script>
import { useAuthStore } from '../store/auth'

export default {
  name: 'HomeView',
  data() {
    return { user: null, error: '' }
  },
  async created() {
    const auth = useAuthStore()
    try {
      this.user = auth.user && auth.user.username ? auth.user : await auth.fetchMe()
    } catch (e) {
      this.error = e.message
    }
  },
  methods: {
    onLogout() {
      useAuthStore().logout()
      this.$router.push('/login')
    }
  }
}
</script>

<style scoped>
.home { max-width: 640px; margin: 40px auto; }
nav { display: flex; gap: 16px; margin: 16px 0; }
.muted { color: #aaa; }
</style>
