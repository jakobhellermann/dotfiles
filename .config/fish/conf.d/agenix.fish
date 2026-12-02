# config from home-manager agenix secret
if test -f "$HOME/.local/state/agenix/user-env"
    source "$HOME/.local/state/agenix/user-env"
end

# nix github api token, avoids unauthenticated api.github.com rate limits
if test -f "$HOME/.local/state/agenix/github-nix"
    set -gx NIX_CONFIG "access-tokens = github.com=$(cat $HOME/.local/state/agenix/github-nix | string trim)"
end
