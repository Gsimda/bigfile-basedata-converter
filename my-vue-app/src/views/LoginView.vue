<template>
  <div class="login">
    <h2>大文件转换平台 · 登录</h2>
    <form @submit.prevent="onLogin">
      <div>
        <label>账号 <input v-model="username" autocomplete="username" /></label>
      </div>
      <div>
        <label>密码 <input v-model="password" type="password" autocomplete="current-password" /></label>
      </div>
      <button type="submit" :disabled="loading">{{ loading ? '登录中…' : '登录' }}</button>
      <p v-if="error" class="err">{{ error }}</p>
    </form>
    <p class="tip">演示账号：admin / admin123（后端 self 模式）</p>
  </div>
</template>

<script>
import { useAuthStore } from '../store/auth'

export default {
  name: 'LoginView',
  data() {
    return { username: 'admin', password: 'admin123', loading: false, error: '' }
  },
  methods: {
    async onLogin() {
      this.loading = true
      this.error = ''
      try {
        await useAuthStore().login(this.username, this.password)
        this.$router.push(this.$route.query.redirect || '/')
      } catch (e) {
        this.error = e.message || '登录失败'
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style scoped>
.login { max-width: 360px; margin: 80px auto; }
.login div { margin: 12px 0; }
input { padding: 6px 8px; }
button { padding: 6px 20px; }
.err { color: #c0392b; }
.tip { color: #888; font-size: 12px; }
</style>
