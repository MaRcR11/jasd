!macro customHeader
  ManifestDPIAware true
!macroend

!macro customInstall
  ; JASD 0.5.1 and older start the update with only /S and expect the installer to open the
  ; app again. Newer versions pass --updated --force-run, and the installer then starts JASD
  ; itself, as the signed in user and not elevated.
  ${if} ${Silent}
  ${andIfNot} ${isUpdated}
  ${andIfNot} ${isForceRun}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${endif}
!macroend
