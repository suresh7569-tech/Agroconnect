describe("AgroConnect Basic Testing", () => {

    test("Inventory calculation is correct", () => {

        const availableQuantity = 40;
        const orderQuantity = 30;

        const remainingQuantity =
            availableQuantity - orderQuantity;

        expect(remainingQuantity).toBe(10);

    });

});