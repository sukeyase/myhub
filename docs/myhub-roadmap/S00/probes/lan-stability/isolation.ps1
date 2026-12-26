$ErrorActionPreference = 'Stop'
try {
    $target = $env:MYHUB_LAN_STABILITY_ADDRESS
    $matched = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
        $_.IPAddress -eq $target -and $_.AddressState -eq 'Preferred'
    })
    if ($matched.Count -ne 1) { exit 1 }

    $adapter = Get-NetAdapter -InterfaceIndex $matched[0].InterfaceIndex
    if ($adapter.Status -ne 'Up' -or
        $adapter.InterfaceDescription -notmatch '^VirtualBox Host-Only (Ethernet )?Adapter( #[0-9]+)?$') { exit 1 }

    $routes = @(Get-NetRoute -PolicyStore ActiveStore -InterfaceIndex $adapter.ifIndex)
    if (!$routes.Count -or @($routes | Where-Object {
        $_.DestinationPrefix -in @('0.0.0.0/0', '::/0') -or $_.NextHop -notin @('0.0.0.0', '::')
    }).Count) { exit 1 }

    $interfaces = @(Get-NetIPInterface -InterfaceIndex $adapter.ifIndex)
    if (!$interfaces.Count -or @($interfaces | Where-Object { $_.Forwarding -ne 'Disabled' }).Count) { exit 1 }
    $bindings = @(Get-NetAdapterBinding -Name $adapter.Name -AllBindings)
    if (!$bindings.Count -or @($bindings | Where-Object { $_.ComponentID -eq 'ms_bridge' -and $_.Enabled }).Count) { exit 1 }
    exit 0
} catch {
    exit 1
}
