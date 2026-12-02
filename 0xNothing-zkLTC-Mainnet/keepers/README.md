# Keeper mainnet

Chạy các việc keeper ở mục 7 của README mainnet mà không cần quyền gì. Mỗi việc đọc trạng thái, mô phỏng, rồi mới gửi: không có việc thì không tốn gas.

| Việc | Khi nào | Làm gì |
| --- | --- | --- |
| `oracle` | mỗi `oracleCheckIntervalSeconds` (mặc định 5 phút) | Nếu `oracleFailureReportedAt != 0` và `clearOracleFailure()` mô phỏng được (oracle đang có giá) thì gửi. Nếu oracle vẫn chết thì chỉ ghi log thời điểm lối thoát mở (`oracleFailureExitAt`). |
| `staking` | mỗi `stakingSyncIntervalSeconds` (mặc định 1 ngày) | Gọi `RewardStaking.sync()`. Sau đó nếu `surplusMintCapacity()` vẫn báo `ready` (lần harvest hết gas) và `releaseSurplus()` mô phỏng được thì gọi thẳng trên N. `ready` không xét tuổi giá, nên một lần phát hành bị chặn vì giá cũ chỉ được ghi log. |

Không có `syncPrice` trên contract mainnet: việc "sync" hằng ngày là `RewardStaking.sync()`. Giá do DIA tự đẩy lên feed.

Các việc keeper khác trong README (giữ sẵn nBTC/nETH, thanh lý vị thế bụi, mua bù rồi `graduateReady`) chưa có ở đây.

## Chạy

```bash
cd 0xNothing-zkLTC-Mainnet/keepers
npm install
node keeper.mjs --task all --dry-run        # một lần, không gửi gì, không cần khoá
KEEPER_PRIVATE_KEY=0x... node keeper.mjs --task oracle   # một lần, cho cron
KEEPER_PRIVATE_KEY=0x... node keeper.mjs --watch         # chạy liên tục
npm test
```

Cấu hình đọc từ `../apps-config/keeper.mainnet.json` (sinh bởi `scripts/build-app-config.mjs`). `KEEPER_CONFIG` đổi đường dẫn, `KEEPER_RPC_URL` đổi RPC. Keeper từ chối chạy khi RPC trả chain ID khác cấu hình. `maxGasPriceGwei` (tuỳ chọn) chặn gửi khi giá gas cao hơn.

Dùng một ví riêng chỉ chứa ít zkLTC để trả gas; ví này không cần quyền gì trên contract.
