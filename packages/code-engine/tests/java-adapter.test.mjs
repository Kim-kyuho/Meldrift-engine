import { before, describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { javaAdapter } from "../dist/languages/java/java-adapter.js";
import { useNodeModulesGrammars, workspaceOf } from "./support/tree-sitter-setup.mjs";

const fileName = "/repo/src/main/java/com/example/service/UserService.java";

const source = `package com.example.service;

import com.example.model.User;
import com.example.repo.*;
import static com.example.util.Strings.trim;

/** Finds users. */
@Service
public class UserService extends BaseService {
    private static final int MAX = 10;
    private final UserRepository repo;
    int count = 0;

    public UserService(UserRepository repo) {
        this.repo = repo;
    }

    public User find(Long id) {
        count++;
        Helper helper = new Helper();
        return repo.findById(id).map(u -> trim(u.name)).orElse(null);
    }

    public User find(String name) {
        return find(Long.valueOf(MAX));
    }

    static class Helper {
        void run() {}
    }

    enum Status { ON, OFF }
}
`;

const workspace = workspaceOf([
    fileName,
    "/repo/src/main/java/com/example/model/User.java",
    "/repo/src/main/java/com/example/repo/UserRepository.java",
    "/repo/src/main/java/com/example/service/BaseService.java",
    "/repo/src/main/java/com/example/util/Strings.java",
]);

describe("java adapter", () => {
    before(async () => {
        useNodeModulesGrammars();
        await javaAdapter.prepare();
    });

    it("maps classes, members and imports to cards", () => {
        const objects = javaAdapter.extractCodeObjects(source, fileName, workspace);
        const summary = objects.map((object) => `${object.kind}:${object.detail}:${object.key}`);

        expect(summary).toEqual([
            "import:import:import:com.example.model.User",
            "import:import:import:com.example.repo.*",
            "import:static import:import:com.example.util.Strings.trim",
            "import:same package:import:com.example.service.BaseService",
            "frame:class:UserService",
            "constant:static final:UserService.MAX",
            "state:final field:UserService.repo",
            "state:field:UserService.count",
            "function:constructor:UserService.UserService(UserRepository)",
            "function:method:UserService.find(Long)",
            "function:method:UserService.find(String)",
            "frame:class:UserService.Helper",
            "function:method:UserService.Helper.run()",
            "entity:enum:UserService.Status",
        ]);

        const wildcard = objects.find((object) => object.key === "import:com.example.repo.*");
        expect(wildcard?.aliases).toEqual(["UserRepository"]);
        expect(objects.find((object) => object.key === "UserService.find(Long)")?.name).toBe("find(Long)");
        expect(objects.find((object) => object.key === "UserService")?.range.start).toBe(source.indexOf("/** Finds"));
    });

    it("resolves relations inside the file", () => {
        const objects = javaAdapter.extractCodeObjects(source, fileName, workspace);
        const relations = javaAdapter.resolveLocalRelations(source, fileName, objects)
            .map((relation) => `${relation.from} -${relation.kind}-> ${relation.to}`);

        expect(relations).toEqual(expect.arrayContaining([
            "UserService -import-> import:com.example.service.BaseService",
            "UserService.repo -import-> import:com.example.repo.*",
            "UserService.UserService(UserRepository) -write-> UserService.repo",
            "UserService.find(Long) -write-> UserService.count",
            "UserService.find(Long) -call-> UserService.Helper",
            "UserService.find(Long) -read-> UserService.repo",
            "UserService.find(Long) -import-> import:com.example.util.Strings.trim",
            "UserService.find(Long) -import-> import:com.example.model.User",
            "UserService.find(String) -call-> UserService.find(Long)",
            "UserService.find(String) -read-> UserService.MAX",
        ]));
        expect(relations).not.toContain("UserService.UserService(UserRepository) -read-> UserService.repo");
    });

    it("exports top-level types and resolves imports to files", () => {
        const objects = javaAdapter.extractCodeObjects(source, fileName, workspace);
        expect(javaAdapter.extractExports(source, fileName, objects)).toEqual([
            { key: "export:UserService", name: "UserService", detail: "public", label: "UserService", targetKey: "UserService" },
        ]);

        expect(javaAdapter.resolveImport({ specifier: "com.example.repo.*", names: ["UserRepository"] }, fileName, workspace))
            .toEqual(["/repo/src/main/java/com/example/repo/UserRepository.java"]);
        expect(javaAdapter.resolveImport({ specifier: "com.example.util.Strings.trim", names: [] }, fileName, workspace))
            .toEqual(["/repo/src/main/java/com/example/util/Strings.java"]);
        expect(javaAdapter.resolveImport({ specifier: "java.util.List", names: [] }, fileName, workspace)).toEqual([]);
        expect(javaAdapter.readImports(source, fileName)).toEqual(expect.arrayContaining([
            { specifier: "com.example.model.User", names: ["User"] },
            { specifier: "com.example.util.Strings.trim", names: ["Strings"] },
            { specifier: "com.example.service.BaseService", names: ["BaseService"] },
            { specifier: "com.example.repo.UserRepository", names: ["UserRepository"] },
        ]));
    });
});
