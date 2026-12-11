# Review package Task 6
## Commits
2313846 chore: exclude scripts from tsc project

## Stat
 tsconfig.json | 11 ++++++++++-
 1 file changed, 10 insertions(+), 1 deletion(-)

## Diff
diff --git a/tsconfig.json b/tsconfig.json
index b9567f6..1ba2474 100644
--- a/tsconfig.json
+++ b/tsconfig.json
@@ -1,6 +1,15 @@
 {
   "extends": "expo/tsconfig.base",
   "compilerOptions": {
     "strict": true
-  }
+  },
+  "exclude": [
+    "node_modules",
+    "babel.config.js",
+    "metro.config.js",
+    "jest.config.js",
+    "android",
+    "ios",
+    "scripts"
+  ]
 }
