# Cấu hình mainnet cho web, ví, subgraph và keeper

Bản đầu. **Chưa có ứng dụng nào đọc các file này**: web, ví và subgraph trong `../0xNothing-zkLTC-Testnet` vẫn gắn cứng testnet 4441. Thư mục này gom mọi giá trị mainnet về một chỗ, có kiểm tra, để bước nối vào ứng dụng chỉ còn là đọc file.

## Nguồn và cách sinh

| Nguồn | Chứa gì |
| --- | --- |
| `../config/network.mainnet.json` | Dữ liệu chain (chain ID, RPC, explorer, Multicall3), domain web, Goldsky, tham số oracle, nhịp keeper. Mục `_status` liệt kê từng giá trị **chưa biết** hoặc **đang đoán**. |
| `../contracts/deployments/mainnet-core.json` | Địa chỉ core, do `DeployMainnetCore` ghi. Chưa có vì chưa deploy. |
| `../0xFi/contracts/deployments/mainnet-fi.json` | Địa chỉ 0xFi, do `Deploy0xFiMainnet` ghi. Chưa có. |

```bash
node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs           # ghi file, liệt kê chỗ còn thiếu
node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs --check   # không ghi, báo lỗi nếu file đã cũ
node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs --strict  # báo lỗi khi còn giá trị đoán hoặc trống
```

Với `MAINNET_MANIFEST_SUFFIX=.rehearsal` script đọc manifest của lần diễn tập trên fork và ghi vào `rehearsal/` (Git bỏ qua).

Script từ chối khi: manifest thuộc chain khác `chain.chainId`; hai manifest ghi khác nhau cho `n`, `pump`, `wzkLTC` hay một oracle; tham số oracle vi phạm quy tắc mà script deploy core bắt buộc (tuổi giá ≥ heartbeat, phí ≥ ngưỡng lệch giá và ≤ 200, hạn mức ≤ 100.000…). Tham số trong manifest core thắng tham số trong file network, vì đó là giá trị đã deploy.

## Các file sinh ra

| File | Thay cho (testnet) |
| --- | --- |
| `web.mainnet.json` | `apps/web/features/fi/config/testnet.generated.json` cùng phần chain/endpoint của `apps/web/lib/publicConfig.ts`. Khoá đổi từ NUSD sang N (`n`, `wzkLtcNPair`, `nMarketplace`…). Không có địa chỉ gauge: đọc `gaugeForPair(pair)` trên `gaugeFactory`. Thêm `oracleGuards` để giao diện hiện phí và tuổi giá. |
| `wallet.mainnet.json` | `apps/wallet/src/config/chain.ts`, `LITVM_NETWORK` trong `networks.ts`, `contracts.ts`. Mainnet chỉ có một collection Pixel (V2) và marketplace N. |
| `subgraphs/0xfi.mainnet.json` | `0xFi/subgraph/subgraph.config.json`. Khoá `nusdAddress` đổi thành `nAddress`. |
| `subgraphs/0xpump.mainnet.json` | `subgraphs/0xpump/subgraph.config.json`, cùng dạng. |
| `subgraphs/0xpixel-n-market.mainnet.json` | Subgraph testnet ghi cứng nguồn trong `subgraph.yaml`; file này chỉ giữ địa chỉ và block bắt đầu. |
| `keeper.mainnet.json` | Mới. Đọc bởi `../keepers/keeper.mjs`. |

Block bắt đầu của mọi nguồn subgraph lấy từ `scriptBlock` của manifest (block lúc script chạy, trước mọi contract nó deploy).

## Giá trị đang đoán

Xem `_status` trong `../config/network.mainnet.json`. Tóm tắt:

- **Chưa biết, để trống:** chain ID, RPC, WebSocket, explorer của LitVM mainnet; mọi địa chỉ contract và địa chỉ feed DIA.
- **Đoán:** tên chain `LitVM`; Multicall3 ở địa chỉ chuẩn `0xca11…ca11`; domain web `https://0xnothing.app` (hiện mọi domain trong `wrangler.jsonc` đang phục vụ testnet); slug Goldsky `litvm` và dùng lại project Goldsky của testnet.
- **Tham số feed DIA (đoán từ số đo testnet):** heartbeat 21.600 s (6 giờ; testnet thấy khoảng cách dài nhất 20.186 s), ngưỡng lệch giá 100 bps (testnet thấy tới 144 bps giữa hai lần cập nhật). Từ đó: tuổi giá khi mint 21.600 s, tuổi giá tối đa 25.200 s, phí mint và redeem 100 bps mỗi chiều, hạn mức mint 25.000 N mỗi giờ. Các số này qua được kiểm tra của script deploy, nhưng phải thay bằng thông số DIA công bố.

## Việc tiếp theo để ứng dụng dùng được (chưa làm)

1. **Web:** chọn bộ cấu hình theo biến build (ví dụ `NEXT_PUBLIC_NETWORK=mainnet`) ở `config/wagmi.ts`, `lib/publicConfig.ts`, `features/fi/config/deployment.ts`, `features/pump/config.ts`, `lib/chainSwitch.ts` và các file marketplace đang ghi cứng 4441. Một Worker riêng (`wrangler` env `mainnet`) với domain và `placement` gần RPC mainnet. Rồi các thay đổi hành vi ở mục 6 README mainnet (phí redeem 2% khi giá cũ, `oracleFailureExitAt`, listing `epoch`, `offerIdOf` và credit `withdrawN`, `mintPaused`/`withdrawPaused`, `permanentLockedByToken`, bỏ mint synth 1:1).
2. **Ví:** thêm mạng mainnet vào `BUILTIN_NETWORKS` và cho `contracts.ts` theo mạng đang chọn thay vì một bộ địa chỉ cố định.
3. **Subgraph:** ABI N, OracleNv2 và marketplace mainnet; handler cho `epoch`, `offerIdOf`, offer bị thay, `mintPaused`/`withdrawPaused`, `permanentLockedByToken`; cho `configure.mjs` nhận đường dẫn cấu hình.
