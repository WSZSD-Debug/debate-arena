/**
 * 备赛模块统一错误类型：路由层捕获后返回 { error: message }。
 * status 约定：400 参数/校验错误、403 权限错误、404 资源不存在、409 状态冲突、502 模型/搜索等上游失败。
 */
class PrepError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PrepError';
    this.status = status;
  }
}

module.exports = { PrepError };
