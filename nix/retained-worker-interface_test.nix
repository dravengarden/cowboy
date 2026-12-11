let
  drift = import ./retained-worker-interface.nix {
    current = ./testdata/retained-worker-interface/current;
    prior = ./testdata/retained-worker-interface/prior;
    files = [ ];
    directories = [ "interface" ];
  };
in assert drift == { "interface/deleted.rs" = null; }; true
