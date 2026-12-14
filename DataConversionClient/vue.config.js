const { defineConfig } = require('@vue/cli-service')

module.exports = defineConfig({
  transpileDependencies: true,
  devServer: {
    port: 8080,
    proxy: {
      // 后端接口（node start.js，默认 3000）
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      },
      // 决策 2：转换结果第一版静态放行（无 token）
      '/results': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      },
      // 网络探测（安全阀 RTT 测量）
      '/health': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true
      }
    }
  }
})
