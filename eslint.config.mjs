import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "docker-dist/**",
      "**/coverage/**",
      "**/node_modules/**",
      "eslint.config.mjs",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "apps/*-worker/src/docker.ts",
            "apps/gateway-worker/src/platform/node/*.ts",
            "scripts/*.mjs",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    files: ["apps/*-worker/src/module/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.type='MemberExpression'][callee.object.property.name='console']",
          message:
            "Use the injected Logger (@wayline/platform/observability/logger); domain and service layers do not log directly.",
        },
      ],
    },
  },
  {
    files: ["apps/*-worker/src/module/*/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // 豁免见 docs/architecture/DDD.md：domain 承载 Drizzle table 映射与数据契约 Zod。
              group: [
                "hono",
                "@hono/**",
                "pg",
                "jose",
                "bcryptjs",
                "@wayline/platform",
                "@wayline/platform/**",
                "**/controller/**",
                "**/infra/**",
              ],
              message:
                "Domain modules may not depend on controllers, infrastructure, or frameworks.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/*-worker/src/module/*/app/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["hono", "@hono/**", "**/controller/**", "**/infra/**"],
              message:
                "Application contracts may depend on Zod and domain modules, but not HTTP frameworks or adapters.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/*-worker/src/module/*/service/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "hono",
                "@hono/**",
                "pg",
                "jose",
                "bcryptjs",
                "@wayline/platform",
                "@wayline/platform/**",
                "**/controller/**",
                "**/infra/**",
              ],
              message: "Application services may depend only on app and domain modules.",
            },
            {
              group: ["**/shared/domain/error"],
              message: "Services must use errors from their owning module domain/error.ts.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Error']",
          message: "Services must use named errors from their module domain/error.ts.",
        },
        {
          selector: "ClassDeclaration[superClass.name='Error']",
          message: "Service error types must be declared in their module domain/error.ts.",
        },
      ],
    },
  },
  {
    files: ["apps/*-worker/src/module/*/controller/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/infra/**"],
              message: "Controllers may not depend on concrete infrastructure adapters.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "VariableDeclarator[init.type='CallExpression'][init.callee.name='createRoute']",
          message: "Inline one-off createRoute calls in router.openapi registrations.",
        },
      ],
    },
  },
);
