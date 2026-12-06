<script setup lang="ts">
import { useRouter } from "vue-router";
import { useAuthStore } from "@/stores/auth";

const router = useRouter();
const auth = useAuthStore();
</script>

<template>
  <section class="page-section compact-section">
    <el-result
      icon="warning"
      :title="auth.sessionError ? '暂时无法访问' : '没有访问权限'"
      :sub-title="auth.sessionError || '当前账号没有该页面的菜单权限，请联系管理员分配权限。'"
    >
      <template #extra>
        <el-button type="primary" @click="router.back()">返回上一页</el-button>
      </template>
    </el-result>
  </section>
</template>
