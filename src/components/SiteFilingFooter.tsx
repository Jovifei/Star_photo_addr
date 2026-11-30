// 备案页脚（ICP / 公安备案）
//
// 这是服务端组件，直接读取构建期/运行期环境变量，产出最小页脚。当前为
// 占位状态：Jovi 未确认真实备案号前，不输出任何「看起来像真号」的号码。
// 启用流程：
//   1. 域名 photo.joviluma.com 完成 ICP 备案（服务中国大陆时必需），拿到备案号；
//   2. 若需要公安备案，取得公安联网备案编号与备案页面链接；
//   3. 在部署环境设置以下环境变量（.env.example 同步登记），删除本文件中的
//      "启用后删除" 分支。

// TODO(Jovi): 填入真实备案号后启用。占位号一律不展示，避免「虚假备案号」。
//   变量写法按仓库约定：必须用字面量 process.env.XXX 引用才能被 Next 内联。
export const PROJECT_ICP_NO = process.env.NEXT_PUBLIC_ICP_NO?.trim() || "";
export const PROJECT_ICP_LINK =
  process.env.NEXT_PUBLIC_ICP_LINK?.trim() ||
  "https://beian.miit.gov.cn";
// 公安备案：编号 + 备案页（公安部全国互联网安全管理平台）。
export const PROJECT_GOV_ICP_NO = process.env.NEXT_PUBLIC_GOV_ICP_NO?.trim() || "";
// 公安备案图标：真实启用时通常在各公安备案页面直接引用备案图标，这里保留
// 图标占位注释位，避免未授权的图片请求。
// export const PROJECT_GOV_ICON_URL = process.env.NEXT_PUBLIC_GOV_ICON_URL?.trim() || "";

export default function SiteFilingFooter() {
  const icp = PROJECT_ICP_NO;
  const gov = PROJECT_GOV_ICP_NO;
  const visible = Boolean(icp || gov);
  // 未配置真实备案号时不渲染任何内容（保持 HTML 干净，也保证 e2e 对
  // footer 的既有断言不变）。
  if (!visible) return null;

  return (
    <footer className="site-filing-footer">
      <div className="site-filing-footer-inner">
        {icp ? (
          <a
            href={PROJECT_ICP_LINK}
            target="_blank"
            rel="noreferrer noopener"
            title="工信部 ICP 备案查询"
          >
            {icp}
          </a>
        ) : null}
        {gov ? (
          // 公安备案的图标属性和链接以实际备案平台为准；当前仅展示编号。
          <a
            href={PROJECT_ICP_LINK}
            target="_blank"
            rel="noreferrer noopener"
            title="公安联网备案查询"
          >
            {gov}
          </a>
        ) : null}
      </div>
    </footer>
  );
}