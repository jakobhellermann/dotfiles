function clonemy -a repo --description 'clone my github repo'
    if test -z "$repo"
        echo "usage: clonemy <repo>" >&2
        return 1
    end

    # if the repo is a fork, clone the root of its fork network and fork it locally
    # .parent would be the direct parent, which for a fork of a fork is another fork
    set --local parent (gh api "repos/jakobhellermann/$repo" --jq '.source.full_name // empty')

    if test -n "$parent"
        if test -d "$repo"
            echo "$repo already exists, running jj fork"
        else
            echo "cloning upstream $parent (it's a fork)"
            jj git clone --colocate git@github.com:$parent
            # clone dir is named after the upstream repo, rename to $repo
            set --local dir (string split / $parent)[-1]
            if test "$dir" != "$repo"
                mv $dir $repo
            end
        end
        cd $repo; or return 1
        jj fork
    else
        if test -d "$repo"
            echo "$repo already exists" >&2
            return 1
        end
        jj git clone --colocate git@github.com:jakobhellermann/$repo
    end
end

complete -c clonemy --no-files -a '(memini gh repo list --limit 1000 --json name -q ".[].name" 2>/dev/null)'
