# open-pose-costume MCP

给 Agent 用的姿势/服饰/人物素材库与生图接口。两种形态共用同一套工具：

- **stdio**：`node mcp/server.mjs`，跑在 Agent 所在机器，能读本地图片路径上传。
- **远程 HTTP**：`POST http://210.126.232.128:38001/mcp`（Streamable HTTP JSON-RPC），图片走 URL 或 base64。

手写零依赖 JSON-RPC（协议面只有 initialize/ping/tools/list/tools/call），不依赖 MCP SDK。

## 工具

| 工具 | 说明 | 额度 |
|---|---|---|
| `search_references` | 按 kind/关键词/分类搜素材库（含 MCP 与网页保存的「我的素材」） | 不消耗 |
| `generate_image` | 姿势+服饰+人物三参考生成；参考可为编号/本地路径(stdio)/URL/base64；`wait` 默认等完成并返回图片，`save_to` 仅 stdio | 1 次/日额度，失败回补 |
| `extract_costume` / `extract_pose` | 从图片提取服饰素材 / 素体姿势 | 1 次 |
| `get_job` | 查任务状态与结果 | 不消耗 |
| `list_history` / `get_stats` | 服务端历史 / 今日用量与剩余额度 | 不消耗 |
| `list_assets` / `get_asset` | MCP 素材库列表/详情 | 不消耗 |
| `add_asset` / `update_asset` / `remove_asset` | 新增/修改/下架素材（软删，可恢复）；改完刷新网页即见 | 不消耗生图额度 |
| `list_descriptions` | 文字描述素材库列表（详细身材描写等），可按关键词/分类筛选 | 不消耗 |
| `add_description` / `update_description` / `remove_description` | 新增/修改/下架文字描述（软删，可恢复） | 不消耗生图额度 |
| `describe_body` | 上传人物图片，AI 分析身材产出详细中文描述文本（图片走本地路径(stdio)/URL/base64） | 1 次，失败回补 |
| `analyze_costume_components` | 服装工坊：识别服装组件清单，可 `scope_categories`/`scope_text` 指定只解析部分 | 1 次，失败回补 |
| `extract_costume_component` | 服装工坊拆解提取：只提取指定单品（label/type/description）；`save_to_asset` 入服饰库 | 1 次 |
| `fuse_costumes` | 服装工坊融合：2-8 件，`mode=set` 套装陈列 / `mode=partial` 部分融合（每项 `part` 取用部分）；`save_to_asset` 入服饰库 | 1 次 |
| `extract_pose`（`target`）/ `tweak_pose` | 姿势工坊：指定人物/部位解析提取 / 按指令微调姿势；`save_to_asset` 入姿势库 | 1 次 |
| `analyze_character_profile` | 角色工坊：面部与身材特征档案分析 | 1 次，失败回补 |
| `generate_character_sheet` | 角色工坊标准角色图：四视角；`outfit` 服装样式、`dimension` 画风、`face_crop` 面部特写双参考、`profile` 档案锁定；无图纯文字生成；`save_to_asset` 入人物库。`outfit=local-nude-model` 为本地专属纯文字虚拟角色四方向标准模特图：禁止 `image`/`profile`/`face_crop`，必须显式 `route=local`，入库自动打 `NSFW` 标签 | 1 次（本地不计） |

工坊出图工具均支持 `route=local`（本地 RTX3060，不计额度，离线明确报错不回落云端）与 `save_to`（仅 stdio）。

生成与网页共用每日 100 次额度与服务端历史。文字描述正文可拼进 `generate_image` 的 `prompt` 补充描述。

## 鉴权

- 远程 `/mcp` 与素材写操作需要独立 MCP token：`Authorization: Bearer <OPC_MCP_TOKEN>`。
- token 在雨云机上生成并存 `/opt/opc/.env`（600）。查看（SSH 到雨云后）：`grep OPC_MCP_TOKEN /opt/opc/.env`。
- 轮换：改 `/opt/opc/.env` 里的 `OPC_MCP_TOKEN` 为新随机值后 `systemctl restart opc-api`，旧 token 立即失效。
- stdio 版可用 `OPC_MCP_TOKEN`，或用站点密码 `OPC_SITE_PASSWORD` 登录换 token（二选一，推荐前者）。

环境变量：`OPC_BASE_URL`（默认 `http://210.126.232.128:38001`）、`OPC_MCP_TOKEN`、`OPC_SITE_PASSWORD`。

## 配置片段

把 `<仓库路径>` 换成本机 clone 路径，`<MCP_TOKEN>` 换机上 token。

### Codex（`~/.codex/config.toml`）

```toml
[mcp_servers.open-pose-costume]
command = "node"
args = ["<仓库路径>/mcp/server.mjs"]
env = { OPC_BASE_URL = "http://210.126.232.128:38001", OPC_MCP_TOKEN = "<MCP_TOKEN>" }
```

### Claude Code（`.mcp.json` 或 `claude mcp add`）

```json
{
  "mcpServers": {
    "open-pose-costume": {
      "command": "node",
      "args": ["<仓库路径>/mcp/server.mjs"],
      "env": { "OPC_BASE_URL": "http://210.126.232.128:38001", "OPC_MCP_TOKEN": "<MCP_TOKEN>" }
    }
  }
}
```

### DSH / OpenClaw（通用 mcpServers JSON）

```json
{
  "mcpServers": {
    "open-pose-costume": {
      "command": "node",
      "args": ["<仓库路径>/mcp/server.mjs"],
      "env": { "OPC_BASE_URL": "http://210.126.232.128:38001", "OPC_MCP_TOKEN": "<MCP_TOKEN>" }
    }
  }
}
```

### 远程 HTTP（只支持远程 MCP 的客户端）

```json
{
  "mcpServers": {
    "open-pose-costume": {
      "url": "http://210.126.232.128:38001/mcp",
      "headers": { "Authorization": "Bearer <MCP_TOKEN>" }
    }
  }
}
```

注意：远程版不支持本地图片路径与 `save_to`，图片用 URL 或 base64；结果返回图片内容、历史 id 与结果图链接（链接需带鉴权头访问）。
