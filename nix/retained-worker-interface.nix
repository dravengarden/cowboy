{ current, prior, files, directories }:
let
  at = root: relative: "${root}/${relative}";
  walk = root: relative:
    if !builtins.pathExists (at root relative) then [ ] else
      let entries = builtins.readDir (at root relative);
      in builtins.concatMap (name:
        let path = "${relative}/${name}";
        in if entries.${name} == "directory" then walk root path else [ path ]
      ) (builtins.attrNames entries);
  # Enumerate both trees. An absent current file is explicit drift, not a
  # missing item in a current-only fileset. Keep null distinct from a digest.
  paths = builtins.attrNames (builtins.listToAttrs (map
    (name: { inherit name; value = true; })
    (files ++ builtins.concatMap (walk current) directories
      ++ builtins.concatMap (walk prior) directories)));
in builtins.listToAttrs (builtins.concatMap (relative:
  let
    now = at current relative;
    before = at prior relative;
    sha256 = if builtins.pathExists now then builtins.hashFile "sha256" now else null;
    old = if builtins.pathExists before then builtins.hashFile "sha256" before else null;
  in if sha256 == old then [ ] else [ { name = relative; value = sha256; } ]
) paths)
