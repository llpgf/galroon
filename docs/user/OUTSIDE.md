# Galroon outside the home

[繁體中文](OUTSIDE.zh-TW.md)

Open the collection on your NAS from a phone or computer away from home, in a browser. It is off until you turn it on,
and no port of your router has to be opened.

Outside you can look through, search and edit the collection. Moving files, backups, updates, accounts and passwords
stay at home.

## Choose one

| | Your own devices only (recommended) | A public address |
| --- | --- | --- |
| Who can see the sign-in page | Devices signed in to your Tailscale account | Anyone |
| To install on each device | Tailscale, once | Nothing |
| The only difference | `tailscale serve` | `tailscale funnel` |

Both use the same address, and you can change your mind later. Tailscale's
[Personal plan](https://tailscale.com/pricing) is free for up to 6 users.

## Turn it on

Steps 1 to 3 are done once. Run the `scripts/nas/` commands on the computer you deploy from. Without it, sign
in to the NAS over SSH as a DSM administrator and write this in place of `scripts/nas/owner.sh <command>`:

```bash
sudo docker exec galroon /opt/galroon/entrypoint.sh owner <command> --data-dir /data --control-dir /run/galroon/control
```

1. **Install Tailscale on the NAS.** The version in Synology's Package Center is
   [no longer supported](https://tailscale.com/docs/integrations/synology). Get the SPK for your model from
   [pkgs.tailscale.com](https://pkgs.tailscale.com/stable/) (a DS920+ is `geminilake`, DSM 7), install it by hand in
   Package Center, open it and sign in.
2. **Turn on MagicDNS and HTTPS certificates** in the [Tailscale admin console](https://login.tailscale.com/admin/dns).
   On its Machines page, note the full name of the NAS (such as `nas.tail1234.ts.net`) and choose **Disable key
   expiry**, or the NAS drops off when its sign-in runs out.
3. **Set up an authenticator app on your phone,** any will do. Signing in takes the 6 digits it shows besides the
   password. They are not text messages, and need neither a phone number nor a connection. Scan the
   picture this shows, then enter the 6 digits from the app:

   ```bash
   scripts/nas/owner.sh second-factor start
   scripts/nas/owner.sh second-factor confirm 123456
   ```

4. **Open Galroon's entrance and restart it,** with the name from step 2:

   ```bash
   scripts/nas/owner.sh remote set --hostname nas.tail1234.ts.net --enable
   ssh galroon-dev@192.168.50.154 'sudo -n /usr/local/bin/docker restart -t 60 galroon'
   ```

   Restarting `galroon` in Container Manager does the same as the second line.

5. **Let Tailscale lead the address to it.** Sign in to the NAS over SSH as a DSM administrator and run one of these.
   The first time it may give you an address to open and agree to HTTPS or Funnel:

   ```bash
   sudo tailscale serve --bg 14840     # your own devices only
   sudo tailscale funnel --bg 14840    # a public address
   ```

   If port 443 of the NAS is taken, add `--https=8443` and put `:8443` after the address. If `tailscale` is not found,
   use `/var/packages/Tailscale/target/bin/tailscale`.

6. **Try it on a phone with Wi-Fi off.** Open `https://nas.tail1234.ts.net/` and enter the owner password and a code.
   The phone stays signed in for 14 days.

## Check it

```bash
scripts/nas/owner.sh remote show     # "state" is open; "signed_in" counts the browsers outside
sudo tailscale serve status          # on the NAS
sudo tailscale funnel status
```

If you chose your own devices only, open the address on a device without Tailscale too. It should not load.

Never point Tailscale or another tunnel at `14800`. That address is for the NAS itself, and Galroon refuses such
connections.

## Turn it off

```bash
scripts/nas/owner.sh remote off      # at once; signs out every browser outside
sudo tailscale serve --https=443 off # or: sudo tailscale funnel --https=443 off
```

## A lost phone

1. In another signed-in browser, sign it out under **Settings → Devices & access**, or run `remote off`.
2. Repeat step 3. The new codes replace the old ones and every browser outside has to sign in again.
3. Remove the phone in the Tailscale admin console. If the password may be known too, run
   `scripts/nas/owner.sh change-password`.

## Cannot sign in

| What you see | Why |
| --- | --- |
| The password or the code is not right | Each code works once, so wait for the next. Check that the phone sets its time by itself |
| Too many wrong codes | Wait at least 15 minutes, or repeat step 3 at home |
| Not available | The entrance is closed, or the address differs from `--hostname` |
| 502, or nothing loads | Galroon was not restarted, or `remote show` does not say `open` |
| Only browsers can sign in from outside | The desktop app and AI assistants cannot use this entrance |

## With a Cloudflare tunnel

This works if you have a domain that is on Cloudflare. The address is public, and Cloudflare ends the encryption on its
own servers, so it can see the contents; Tailscale cannot. Create a tunnel as
[Cloudflare describes](https://developers.cloudflare.com/tunnel/get-started/), run `cloudflared` with host networking,
set the service to `http://localhost:14840` and leave the Host header alone. Add `--via cloudflare` in step 4.
