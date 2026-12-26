# 在外面使用 Galroon

[English](OUTSIDE.md)

讓你在外面用手機或電腦的瀏覽器打開 NAS 上的收藏。預設關閉，要自己開；路由器不用開任何連接埠。

在外面可以瀏覽、搜尋和編輯收藏。搬移檔案、備份、更新、帳號和密碼要回家才能操作。

## 先選一種

| | 只限自己的裝置（建議） | 公開網址 |
| --- | --- | --- |
| 誰看得到登入頁 | 只有登入了你的 Tailscale 帳號的裝置 | 任何人 |
| 在外面要裝什麼 | 手機和電腦各裝一次 Tailscale | 不用裝 |
| 差別只在 | `tailscale serve` | `tailscale funnel` |

兩種用同一個網址，之後可以改。[Tailscale 的個人方案](https://tailscale.com/pricing)免費，最多 6 個使用者。

## 開通

前面三步只做一次。`scripts/nas/` 的指令在平常部署用的電腦上執行。手邊沒有那台電腦時，用 DSM 的管理員帳號 SSH 進 NAS，
把 `scripts/nas/owner.sh <指令>` 換成：

```bash
sudo docker exec galroon /opt/galroon/entrypoint.sh owner <指令> --data-dir /data --control-dir /run/galroon/control
```

1. **NAS 裝 Tailscale。** [Tailscale 不再支援套件中心裡的版本](https://tailscale.com/docs/integrations/synology)，請從
   [pkgs.tailscale.com](https://pkgs.tailscale.com/stable/) 下載適合你機型的 SPK（DS920+ 是 `geminilake`，DSM 7），
   在套件中心按「手動安裝」，再打開它登入。
2. **在 [Tailscale 管理頁](https://login.tailscale.com/admin/dns)開啟 MagicDNS 和 HTTPS 憑證。**
   在 Machines 頁找到 NAS，記下完整名稱（像 `nas.tail1234.ts.net`），並選 **Disable key expiry**，否則登入到期後會連不上。
3. **綁定驗證器 App。** 登入時除了密碼，還要輸入驗證器 App 顯示的 6 位數字。它不是簡訊，不需要電話號碼，手機沒有網路也能用。
   先在手機裝一個（Google Authenticator、1Password、密碼 App 都可以）。

   ```bash
   scripts/nas/owner.sh second-factor start
   ```

   用 App 掃描畫面上的圖，再把 App 顯示的 6 位數字填進來：

   ```bash
   scripts/nas/owner.sh second-factor confirm 123456
   ```

4. **打開 Galroon 的外網入口，再重新啟動。** 換成第 2 步記下的名稱：

   ```bash
   scripts/nas/owner.sh remote set --hostname nas.tail1234.ts.net --enable
   ssh galroon-dev@192.168.50.154 'sudo -n /usr/local/bin/docker restart -t 60 galroon'
   ```

   第二行也可以在 Container Manager 裡把 `galroon` 重新啟動代替。

5. **讓 Tailscale 把網址接到入口。** 用 DSM 的管理員帳號 SSH 進 NAS，選一行執行：

   ```bash
   sudo tailscale serve --bg 14840     # 只限自己的裝置
   sudo tailscale funnel --bg 14840    # 公開網址
   ```

   第一次執行時它可能會給一個網址，請你在瀏覽器裡同意開啟 HTTPS 或 Funnel。

   NAS 的 443 已經被別的服務用掉時，加上 `--https=8443`，網址後面也要加 `:8443`。
   顯示找不到 `tailscale` 時，改用 `/var/packages/Tailscale/target/bin/tailscale`。

6. **在手機關掉 Wi-Fi 試一次。** 打開 `https://nas.tail1234.ts.net/`，輸入擁有者密碼和驗證器 App 的 6 位數字。這台手機會保持登入 14 天。

## 檢查

```bash
scripts/nas/owner.sh remote show     # state 是 open，signed_in 是外面登入中的瀏覽器數
sudo tailscale serve status          # 在 NAS 上；寫 tailnet only 就只有自己的裝置能連
sudo tailscale funnel status         # 寫 Funnel on 就是公開的
```

選「只限自己的裝置」時，請再用一台沒登入 Tailscale 的裝置打開網址，應該連不上。

絕對不要把 Tailscale 或其他通道接到 `14800`。那是給 NAS 本機用的，Galroon 會拒絕這種連線。

## 關閉

```bash
scripts/nas/owner.sh remote off      # 馬上生效，外面的瀏覽器全部登出
sudo tailscale serve --https=443 off # 或 sudo tailscale funnel --https=443 off
```

## 手機不見了

1. 用另一台登入中的瀏覽器到 **設定 → 裝置與存取**，把那台登出。或執行 `remote off` 全部登出。
2. 重做第 3 步，新的驗證碼會取代舊的，外面的瀏覽器都要重新登入。
3. 在 Tailscale 管理頁移除那台手機。覺得密碼也外洩時，執行 `scripts/nas/owner.sh change-password`。

## 登不進去

| 看到的 | 原因 |
| --- | --- |
| 密碼或驗證碼不正確 | 每組驗證碼只能用一次，等下一組再試。也確認手機時間是自動設定 |
| 驗證碼錯太多次 | 至少等 15 分鐘，或回家重做第 3 步 |
| Not available | 入口關著，或網址和 `--hostname` 不同 |
| 502 或連不上 | Galroon 還沒重新啟動，或 `remote show` 不是 `open` |
| Only browsers can sign in from outside | 桌面版和 AI 助理不能走這個入口，請用瀏覽器 |

## 用 Cloudflare Tunnel

有自己的網域、而且網域已經放在 Cloudflare 時也可以用。它是公開網址，而且 Cloudflare 會在自己的伺服器解開加密，
看得到內容；Tailscale 看不到。

照 [Cloudflare 的說明](https://developers.cloudflare.com/tunnel/get-started/)建立通道，`cloudflared` 的 container 要用
host 網路，服務填 `http://localhost:14840`，不要改 Host 標頭。第 4 步的指令加上 `--via cloudflare`。
