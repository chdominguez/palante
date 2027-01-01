# The panel in Orca

[`apps/orca`](../apps/orca) adds a panel to the sidebar of the Orca desktop app that shows the QR code and lists the connected phones. Orca runs plugins on the machine of its window, so there are two ways to reach the server, which stays a program of its own:

- **On the same machine**, it runs the command of the clone it is in, and starts the server if it is down. Orca does not pass `PALANTE_CONFIG` or the `XDG_` folders on, so the config and the state have to be in their usual places. With [Sign-in](configuration.md#sign-in), the server only starts from its service.
- **On another one**, the panel asks for the address of the deck. It works behind Tailscale, which tells the server who asks, and not with Sign-in.

[The setup](../README.md#install) adds it from its clone, which the first way needs, like `orca plugin dev load apps/orca`. For the second, open Settings › Plugins › Add plugin › From a folder in Orca, choose `apps/orca` and enable it.
