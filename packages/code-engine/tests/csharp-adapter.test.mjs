import { before, describe, it } from "node:test";
import { expect } from "./support/expect.mjs";
import { cSharpAdapter } from "../dist/languages/csharp/csharp-adapter.js";
import { useNodeModulesGrammars, workspaceOf } from "./support/tree-sitter-setup.mjs";

const fileName = "/repo/src/Services/UserService.cs";

const source = `using System;
using MyApp.Core.Models;
using Json = System.Text.Json;

namespace MyApp.Core.Services;

/// <summary>Finds users.</summary>
public partial class UserService : BaseService
{
    private const int Max = 10;
    private readonly IUserRepository _repo;
    public int Count { get; set; }
    public string Label => $"{Max}";

    public UserService(IUserRepository repo)
    {
        _repo = repo;
    }

    public User Find(long id)
    {
        Count++;
        var helper = new Helper();
        return _repo.FindById(id);
    }

    public User Find(string name)
    {
        this.Count = 2;
        return Find(Max);
    }

    private class Helper
    {
        void Run() {}
    }

    public enum Status { On, Off }
}

internal record UserDto(string Name, int Age);
`;

const workspace = workspaceOf([], {
    "MyApp.Core.Models.User": ["/repo/src/Models/User.cs"],
    "MyApp.Core.Services.BaseService": ["/repo/src/Services/BaseService.cs"],
    "MyApp.Core.IUserRepository": ["/repo/src/IUserRepository.cs"],
    "MyApp.Core.Services.UserService": [fileName, "/repo/src/Services/UserService.Part.cs"],
});

describe("c# adapter", () => {
    before(async () => {
        useNodeModulesGrammars();
        await cSharpAdapter.prepare();
    });

    it("maps types, members and usings to cards", () => {
        const objects = cSharpAdapter.extractCodeObjects(source, fileName, workspace);
        const summary = objects.map((object) => `${object.kind}:${object.detail}:${object.key}`);

        expect(summary).toEqual([
            "import:using:import:System",
            "import:using:import:MyApp.Core.Models",
            "import:using alias:import:System.Text.Json",
            "import:same namespace:import:MyApp.Core.Services.BaseService",
            "import:same namespace:import:MyApp.Core.IUserRepository",
            "frame:class:UserService",
            "constant:const:UserService.Max",
            "state:readonly field:UserService._repo",
            "state:property:UserService.Count",
            "function:property:UserService.Label",
            "function:constructor:UserService.UserService(IUserRepository)",
            "function:method:UserService.Find(long)",
            "function:method:UserService.Find(string)",
            "frame:class:UserService.Helper",
            "function:method:UserService.Helper.Run()",
            "entity:enum:UserService.Status",
            "entity:record:UserDto",
        ]);
        expect(objects.find((object) => object.key === "import:MyApp.Core.Models")?.aliases).toEqual(["User"]);
        expect(objects.find((object) => object.key === "UserService")?.range.start).toBe(source.indexOf("/// <summary>"));
    });

    it("resolves relations inside the file", () => {
        const objects = cSharpAdapter.extractCodeObjects(source, fileName, workspace);
        const relations = cSharpAdapter.resolveLocalRelations(source, fileName, objects)
            .map((relation) => `${relation.from} -${relation.kind}-> ${relation.to}`);

        expect(relations).toEqual(expect.arrayContaining([
            "UserService -import-> import:MyApp.Core.Services.BaseService",
            "UserService._repo -import-> import:MyApp.Core.IUserRepository",
            "UserService.Label -read-> UserService.Max",
            "UserService.UserService(IUserRepository) -write-> UserService._repo",
            "UserService.Find(long) -write-> UserService.Count",
            "UserService.Find(long) -call-> UserService.Helper",
            "UserService.Find(long) -read-> UserService._repo",
            "UserService.Find(long) -import-> import:MyApp.Core.Models",
            "UserService.Find(string) -write-> UserService.Count",
            "UserService.Find(string) -call-> UserService.Find(long)",
        ]));
        expect(relations).not.toContain("UserService.UserService(IUserRepository) -read-> UserService._repo");
    });

    it("links type positions only to type cards", () => {
        const orderFile = "/repo/src/Orders/Order.cs";
        const orderSource = `namespace Shop;

public record Address(string Street);

public class Order
{
    public Address Address { get; private set; }

    public Order(Address address)
    {
        Address = address;
    }
}
`;
        const objects = cSharpAdapter.extractCodeObjects(orderSource, orderFile, workspace);
        const relations = cSharpAdapter.resolveLocalRelations(orderSource, orderFile, objects)
            .map((relation) => `${relation.from} -${relation.kind}-> ${relation.to}`);

        expect(relations).toEqual(expect.arrayContaining([
            "Order.Address -type-> Address",
            "Order.Order(Address) -type-> Address",
            "Order.Order(Address) -write-> Order.Address",
        ]));
        expect(relations).not.toContain("Order.Order(Address) -read-> Order.Address");
    });

    it("reads declarations, exports and resolves usings", () => {
        expect(cSharpAdapter.readDeclarations?.(source, fileName)).toEqual([
            "MyApp.Core.Services.UserService",
            "MyApp.Core.Services.UserDto",
        ]);

        const objects = cSharpAdapter.extractCodeObjects(source, fileName, workspace);
        expect(cSharpAdapter.extractExports(source, fileName, objects).map((item) => `${item.detail} ${item.name}`))
            .toEqual(["public UserService", "internal UserDto"]);

        expect(cSharpAdapter.resolveImport({ specifier: "MyApp.Core.Models", names: ["User"] }, fileName, workspace))
            .toEqual(["/repo/src/Models/User.cs"]);
        expect(cSharpAdapter.resolveImport({ specifier: "MyApp.Core.Services.UserService", names: [] }, fileName, workspace))
            .toEqual(["/repo/src/Services/UserService.Part.cs"]);
        expect(cSharpAdapter.readImports(source, fileName)).toEqual(expect.arrayContaining([
            { specifier: "System.Text.Json", names: ["Json"] },
            { specifier: "MyApp.Core.Models.User", names: ["User"] },
            { specifier: "MyApp.Core.Services.BaseService", names: ["BaseService"] },
        ]));
    });
});
