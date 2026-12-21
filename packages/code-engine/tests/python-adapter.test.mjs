import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { pythonAdapter } from "../dist/languages/python/python-adapter.js";
import { useNodeModulesGrammars, workspaceOf } from "./support/tree-sitter-setup.mjs";

const projectRoot = path.resolve("tests/fixtures/python-project");
const fileName = path.join(projectRoot, "app/services/user_service.py");
const source = fs.readFileSync(fileName, "utf8");
const workspace = workspaceOf([
    fileName,
    path.join(projectRoot, "app/core/db.py"),
    path.join(projectRoot, "app/services/utils.py"),
]);

describe("python adapter", () => {
    before(async () => {
        useNodeModulesGrammars();
        await pythonAdapter.prepare();
    });

    it("maps classes, functions and module values to cards", () => {
        const objects = pythonAdapter.extractCodeObjects(source, fileName, workspace);
        const summary = objects.map((object) => `${object.kind}:${object.detail}:${object.key}`);

        expect(summary).toEqual([
            "import:import:import:os",
            "import:import:import:app.core.db",
            "import:import:import:.",
            "import:import:import:..core.db",
            "import:import:import:typing",
            "constant:const:MAX_USERS",
            "state:global:counter",
            "entity:type:UserId",
            "entity:@dataclass:User",
            "frame:class:UserService",
            "state:attribute:UserService.limit",
            "function:constructor:UserService.__init__",
            "state:instance:UserService.repo",
            "state:instance:UserService.count",
            "function:property:UserService.size",
            "function:method:UserService.find",
            "function:function:helper",
        ]);
        expect(objects.find((object) => object.key === "import:..core.db")?.aliases).toEqual(["Session", "eng"]);
        expect(objects.find((object) => object.key === "import:app.core.db")?.aliases).toEqual(["database"]);
        expect(objects.find((object) => object.key === "User")?.range.start).toBe(source.indexOf("# Stored user."));
    });

    it("resolves relations inside the file", () => {
        const objects = pythonAdapter.extractCodeObjects(source, fileName, workspace);
        const relations = pythonAdapter.resolveLocalRelations(source, fileName, objects)
            .map((relation) => `${relation.from} -${relation.kind}-> ${relation.to}`);

        expect(relations).toEqual(expect.arrayContaining([
            "UserService.__init__ -import-> import:..core.db",
            "UserService.__init__ -write-> UserService.repo",
            "UserService.__init__ -write-> UserService.count",
            "UserService.size -read-> UserService.count",
            "UserService.find -type-> UserId",
            "UserService.find -type-> User",
            "UserService.find -write-> counter",
            "UserService.find -write-> UserService.count",
            "UserService.find -read-> UserService.repo",
            "UserService.find -call-> helper",
            "UserService.find -read-> MAX_USERS",
            "helper -import-> import:.",
            "helper -import-> import:..core.db",
        ]));
        expect(relations).not.toContain("UserService.find -read-> UserService.limit");
        expect(relations).not.toContain("helper -read-> UserService.limit");
    });

    it("reads definitions inside module-level if and try blocks", () => {
        const compatFile = path.join(projectRoot, "app/compat.py");
        const compatSource = [
            "try:",
            "    from fast import parse",
            "except ImportError:",
            "    def parse(text):",
            "        return text",
            "",
            "if WINDOWS:",
            "    SEPARATOR = '\\\\'",
            "else:",
            "    SEPARATOR = '/'",
            "",
            "def split(path):",
            "    return parse(path).split(SEPARATOR)",
            "",
        ].join("\n");

        const objects = pythonAdapter.extractCodeObjects(compatSource, compatFile, workspace);
        expect(objects.map((object) => `${object.kind}:${object.key}`)).toEqual([
            "import:import:fast",
            "function:parse",
            "constant:SEPARATOR",
            "function:split",
        ]);

        const relations = pythonAdapter.resolveLocalRelations(compatSource, compatFile, objects)
            .map((relation) => `${relation.from} -${relation.kind}-> ${relation.to}`);
        expect(relations).toEqual(expect.arrayContaining([
            "split -call-> parse",
            "split -read-> SEPARATOR",
        ]));

        expect(pythonAdapter.extractExports(compatSource, compatFile, objects).map((item) => `${item.name} ${item.targetKey}`))
            .toEqual(["parse parse", "SEPARATOR SEPARATOR", "split split"]);
    });

    it("exports __all__ names and resolves modules to files", () => {
        const objects = pythonAdapter.extractCodeObjects(source, fileName, workspace);
        expect(pythonAdapter.extractExports(source, fileName, objects).map((item) => `${item.detail} ${item.name} ${item.targetKey}`))
            .toEqual(["__all__ UserService UserService", "__all__ MAX_USERS MAX_USERS"]);

        const resolve = (specifier, names = []) => {
            return pythonAdapter.resolveImport({ specifier, names }, fileName, workspace)
                .map((file) => path.relative(projectRoot, file));
        };
        expect(resolve("..core.db", ["Session"])).toEqual(["app/core/db.py"]);
        expect(resolve(".", ["utils"])).toEqual(["app/services/__init__.py", "app/services/utils.py"]);
        expect(resolve("app.core.db")).toEqual(["app/core/db.py"]);
        expect(resolve("os")).toEqual([]);
        expect(pythonAdapter.readImportSpecifiers(source, fileName)).toEqual([
            "os",
            "app.core.db",
            ".",
            ".utils",
            "..core.db",
            "..core.db.Session",
            "..core.db.engine",
            "typing",
            "typing.TypeAlias",
        ]);
    });
});
