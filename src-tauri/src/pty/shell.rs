pub fn default_shell() -> (String, Vec<String>) {
    #[cfg(unix)]
    {
        if let Ok(s) = std::env::var("SHELL") {
            if !s.is_empty() {
                return (s, vec!["-l".into()]);
            }
        }
        for cand in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
            if std::path::Path::new(cand).exists() {
                return (cand.into(), vec!["-l".into()]);
            }
        }
        ("/bin/sh".into(), vec![])
    }

    #[cfg(windows)]
    {
        if let Ok(p) = which::which("pwsh.exe") {
            return (p.to_string_lossy().into_owned(), vec!["-NoLogo".into()]);
        }
        if let Ok(p) = which::which("powershell.exe") {
            return (p.to_string_lossy().into_owned(), vec!["-NoLogo".into()]);
        }
        let comspec = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into());
        (comspec, vec![])
    }
}
